// invoices.js – monthly invoice generation, preview, PDF, print, issue, void
import { list, get, ref, db, runTransaction, writeBatch, updateDoc, audit } from "./lib.js";
import { $, esc, money, round2, sum, pad, fmtDate, fmtStamp, monthName, badge, table, onAct, formModal, toast, thisMonth, LIVE, printHTML } from "./util.js";
import { openPayment } from "./payments.js";

// Completed lessons of that student+month that are not on any invoice yet
const eligible = (lessons, sid, month) => lessons
  .filter(l => l.studentId === sid && l.status === "Completed" && !l.invoiceId && l.start.slice(0, 7) === month)
  .sort((a, b) => a.start.localeCompare(b.start));

export async function render(el) {
  let invoices = [], profile = {};
  el.innerHTML = `<div class="bar"><h2>Invoices</h2><button class="btn" data-act="gen">+ Generate invoice</button></div><div id="sum"></div><div id="tbl"></div>`;
  const draw = () => {
    const live = invoices.filter(i => LIVE.includes(i.status));
    $("#sum", el).innerHTML = `<div class="cards">
      <div class="stat"><span>Total invoices</span><b>${live.length}</b></div>
      <div class="stat"><span>Total billed</span><b>${money(sum(live, i => i.total))}</b></div>
      <div class="stat"><span>Payments collected</span><b>${money(sum(live, i => i.paid))}</b></div>
      <div class="stat accent"><span>Outstanding</span><b>${money(sum(live, i => i.total - (i.paid || 0)))}</b></div></div>`;
    const rows = [...invoices].sort((a, b) => b.month.localeCompare(a.month) || b.number.localeCompare(a.number)).map(i => [
      esc(i.number), esc(i.studentName), monthName(i.month), money(i.total), money(i.paid || 0),
      LIVE.includes(i.status) ? money(round2(i.total - (i.paid || 0))) : "–", badge(i.status),
      `<button class="btn sm ghost" data-act="view" data-id="${i.id}">Open</button>`]);
    $("#tbl", el).innerHTML = table(["Invoice", "Student", "Month", "Total", "Paid", "Balance", "Status", ""], rows);
  };
  const load = async () => { [invoices, profile] = await Promise.all([list("invoices"), get("settings", "profile").then(p => p || {})]); draw(); };
  onAct(el, { gen: () => openGenerate(load), view: id => openInvoice(invoices.find(i => i.id === id), profile, load) });
  await load();
}

// ---------- Generate ----------
export async function openGenerate(done = () => {}) {
  const [students, lessons, invoices] = await Promise.all([list("students"), list("lessons"), list("invoices")]);
  formModal({
    title: "Generate monthly invoice", submitText: "Create invoice",
    html: `
      <label>Billing month<input type="month" name="month" value="${thisMonth()}" required></label>
      <label>Student<select name="studentId" required><option value="">Select…</option>${students.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select></label>
      <div id="pv" class="muted">Choose a student to preview.</div>
      <div class="row2"><label>Adjustment (RM, optional, − to reduce)<input type="number" step="0.01" name="adj" value="0"></label><label>Adjustment note<input name="adjNote"></label></div>
      <label>After creating<select name="mode"><option value="Issued">Issue now</option><option value="Draft">Save as draft</option></select></label>`,
    onOpen: f => {
      const pv = () => {
        const box = $("#pv", f);
        if (!f.studentId.value || !f.month.value) { box.textContent = "Choose a student to preview."; return; }
        const el = eligible(lessons, f.studentId.value, f.month.value);
        box.innerHTML = el.length
          ? table(["Date", "Subject", "Hours", "Rate", "Amount"], el.map(l => [fmtDate(l.start), esc(l.subject), l.hours.toFixed(2), money(l.rate), money(l.fee)]))
            + `<p><b>Subtotal ${money(sum(el, l => l.fee))}</b> · ${sum(el, l => l.hours).toFixed(2)} hours</p>`
          : "No completed, uninvoiced lessons for this month – no invoice is needed.";
      };
      f.month.onchange = f.studentId.onchange = pv;
    },
    onSubmit: async (d, close) => {
      if (!/^\d{4}-\d{2}$/.test(d.month)) throw new Error("Choose a valid billing month.");
      const lines = eligible(lessons, d.studentId, d.month);
      if (!lines.length) throw new Error("No completed, uninvoiced lessons for that student and month.");
      const s = students.find(x => x.id === d.studentId);
      const existing = invoices.filter(i => i.studentId === d.studentId && i.month === d.month);
      const hasLive = existing.some(i => i.status !== "Void");
      if (hasLive && !confirm("An invoice already exists for this student and month.\nCreate a SUPPLEMENTARY invoice for the extra lessons only?")) return;
      const id = `${d.studentId}_${d.month}_${existing.length + 1}`;   // fixed ID => the same invoice can never be created twice
      const items = lines.map(l => ({ lessonId: l.id, date: l.start.slice(0, 10), subject: l.subject, hours: l.hours, rate: l.rate, amount: l.fee }));
      const subtotal = sum(items, i => i.amount), adjustments = round2(d.adj || 0), total = round2(subtotal + adjustments);
      if (total < 0) throw new Error("The total cannot be negative.");
      const [y, m] = d.month.split("-").map(Number), last = new Date(y, m, 0).getDate();
      const now = new Date().toISOString();

      await runTransaction(db, async tx => {
        // 1) ALL reads first
        const iref = ref("invoices", id), pref = ref("settings", "profile");
        if ((await tx.get(iref)).exists()) throw new Error("That invoice already exists – refresh and check.");
        const psnap = await tx.get(pref), p = psnap.exists() ? psnap.data() : {};
        const snaps = await Promise.all(items.map(i => tx.get(ref("lessons", i.lessonId))));
        snaps.forEach(sn => { if (!sn.exists() || sn.data().invoiceId || sn.data().status !== "Completed") throw new Error("A lesson was already invoiced or changed – refresh and try again."); });
        // 2) then ALL writes
        const n = p.nextInvoice || 1;
        const number = `${p.invoicePrefix || "INV"}-${d.month.replace("-", "")}-${String(n).padStart(3, "0")}`;
        tx.set(iref, { number, studentId: s.id, studentName: s.name, parentName: s.parentName || "", month: d.month, periodStart: `${d.month}-01`, periodEnd: `${d.month}-${pad(last)}`,
          items, subtotal, adjustments, adjustmentNote: d.adjNote || "", total, paid: 0, status: d.mode, supplementary: hasLive, issuedAt: d.mode === "Issued" ? now : null, createdAt: now });
        tx.set(pref, { nextInvoice: n + 1 }, { merge: true });
        items.forEach(i => tx.update(ref("lessons", i.lessonId), { invoiceId: id }));
      });
      audit("invoice.create", id); close(); toast("Invoice created"); done();
    }
  });
}

// ---------- View / actions ----------
export function invoiceHTML(inv, p) {
  const hours = sum(inv.items, i => i.hours);
  return `<div class="inv">
    <div class="invh"><div><h2>${esc(p.businessName || p.tutorName || "Tutor")}</h2><p>${esc(p.address || "")}<br>${esc(p.phone || "")} ${esc(p.email || "")}</p></div>
    <div class="r"><h1>INVOICE</h1><p><b>${esc(inv.number)}</b>${inv.supplementary ? " (Supplementary)" : ""}<br>Issued: ${inv.issuedAt ? fmtStamp(inv.issuedAt) : "Draft"}<br>Period: ${fmtDate(inv.periodStart)} – ${fmtDate(inv.periodEnd)}</p></div></div>
    <p><b>Billed to:</b> ${esc(inv.parentName || inv.studentName)} (student: ${esc(inv.studentName)})</p>
    ${table(["Date", "Subject", "Hours", "Rate", "Amount"], inv.items.map(i => [fmtDate(i.date), esc(i.subject), i.hours.toFixed(2), money(i.rate), money(i.amount)]))}
    <p class="r">Total hours: ${hours.toFixed(2)}<br>Subtotal: ${money(inv.subtotal)}${inv.adjustments ? `<br>Adjustment${inv.adjustmentNote ? ` (${esc(inv.adjustmentNote)})` : ""}: ${money(inv.adjustments)}` : ""}<br>
    <b>Total payable: ${money(inv.total)}</b><br>Paid: ${money(inv.paid || 0)} · <b>Balance: ${money(round2(inv.total - (inv.paid || 0)))}</b></p>
    <p><b>Payment instructions</b><br>${esc(p.payInstructions || "").replace(/\n/g, "<br>")}<br>${esc(p.bank || "").replace(/\n/g, "<br>")}</p>
    <p>Status: ${badge(inv.status)}</p></div>`;
}

export function downloadPdf(inv, p) {
  const { jsPDF } = window.jspdf, d = new jsPDF({ unit: "mm", format: "a4" });
  let y = 20;
  d.setFont("helvetica", "bold"); d.setFontSize(16); d.text(p.businessName || p.tutorName || "Tutor", 15, y);
  d.setFontSize(20); d.text("INVOICE", 195, y, { align: "right" });
  d.setFont("helvetica", "normal"); d.setFontSize(10); y += 6;
  [p.address, [p.phone, p.email].filter(Boolean).join("   ")].filter(Boolean).forEach(t => { d.text(String(t), 15, y); y += 5; });
  let y2 = 26;
  [`No: ${inv.number}${inv.supplementary ? " (Supplementary)" : ""}`, `Issued: ${inv.issuedAt ? fmtStamp(inv.issuedAt) : "Draft"}`, `Period: ${fmtDate(inv.periodStart)} - ${fmtDate(inv.periodEnd)}`]
    .forEach(t => { d.text(t, 195, y2, { align: "right" }); y2 += 5; });
  y = Math.max(y, y2) + 6;
  d.text(`Billed to: ${inv.parentName || inv.studentName}   (Student: ${inv.studentName})`, 15, y); y += 10;
  const head = () => {
    d.setFont("helvetica", "bold"); d.text("Date", 15, y); d.text("Subject", 45, y); d.text("Hours", 120, y, { align: "right" });
    d.text("Rate", 150, y, { align: "right" }); d.text("Amount", 195, y, { align: "right" }); d.line(15, y + 2, 195, y + 2); y += 8; d.setFont("helvetica", "normal");
  };
  head();
  inv.items.forEach(i => {
    if (y > 270) { d.addPage(); y = 20; head(); }
    d.text(fmtDate(i.date), 15, y); d.text(String(i.subject), 45, y); d.text(i.hours.toFixed(2), 120, y, { align: "right" });
    d.text(money(i.rate), 150, y, { align: "right" }); d.text(money(i.amount), 195, y, { align: "right" }); y += 7;
  });
  d.line(15, y - 3, 195, y - 3); y += 3;
  const row = (l, v, b) => { d.setFont("helvetica", b ? "bold" : "normal"); d.text(l, 150, y, { align: "right" }); d.text(v, 195, y, { align: "right" }); y += 6; };
  row("Subtotal", money(inv.subtotal));
  if (inv.adjustments) row("Adjustment", money(inv.adjustments));
  row("Total payable", money(inv.total), true);
  if (inv.paid) row("Paid", money(inv.paid));
  row("Balance", money(round2(inv.total - (inv.paid || 0))), true);
  y += 8; d.setFont("helvetica", "bold"); d.text("Payment instructions", 15, y); y += 6; d.setFont("helvetica", "normal");
  [p.payInstructions, p.bank].filter(Boolean).forEach(t => d.splitTextToSize(String(t), 180).forEach(line => { d.text(line, 15, y); y += 5; }));
  d.text(`Status: ${inv.status}`, 15, y + 4);
  d.save(`${inv.number}.pdf`);
}

export function openInvoice(inv, p, done = () => {}) {
  const acts = [["pdf", "Download PDF"], ["print", "Print"]];
  if (inv.status === "Draft") acts.push(["issue", "Issue invoice"], ["void", "Void"]);
  if (inv.status === "Issued") acts.push(["pay", "Record payment"], ["void", "Void"]);
  if (inv.status === "Partially Paid") acts.push(["pay", "Record payment"]);
  formModal({
    title: inv.number, cancelText: "Close",
    html: invoiceHTML(inv, p) + `<div class="acts">${acts.map(([a, t]) => `<button type="button" class="btn sm ${a === "void" ? "warn" : ""}" data-act="${a}">${t}</button>`).join("")}</div>`,
    onOpen: (f, close) => onAct(f, {
      pdf: () => downloadPdf(inv, p),
      print: () => printHTML(invoiceHTML(inv, p)),
      pay: () => { close(); openPayment(inv.id, done); },
      issue: async () => {
        if (!confirm("Issue this invoice? Issued invoices cannot be edited.")) return;
        await updateDoc(ref("invoices", inv.id), { status: "Issued", issuedAt: new Date().toISOString() });
        audit("invoice.issue", inv.id); close(); toast("Invoice issued"); done();
      },
      void: async () => {
        if ((inv.paid || 0) > 0) { toast("Cannot void: payments exist."); return; }
        if (!confirm("Void this invoice? Its lessons become billable again.")) return;
        const b = writeBatch(db);
        b.update(ref("invoices", inv.id), { status: "Void", voidedAt: new Date().toISOString() });
        inv.items.forEach(i => b.update(ref("lessons", i.lessonId), { invoiceId: null }));
        await b.commit(); audit("invoice.void", inv.id); close(); toast("Invoice voided"); done();
      }
    })
  });
}
