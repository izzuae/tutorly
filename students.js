// students.js – directory, registration form, student profile (5 tabs) and rate changes
import { list, get, ref, col, db, doc, setDoc, updateDoc, writeBatch, audit } from "./lib.js";
import { $, esc, money, sum, today, addDays, fmtDate, badge, table, onAct, formModal, toast, rateFor, currentRate, LIVE, round2 } from "./util.js";
import { mountCalendar } from "./calendar.js";

export async function render(el, id) { return id && /^[\w-]+$/.test(id) ? profile(el, id) : directory(el); }  // only plain IDs allowed from the address bar

// ---------- Add / edit student ----------
export function openStudentForm(s, done = () => {}) {
  const v = s || { name: "", parentName: "", parentContact: "", email: "", level: "", subjects: [], status: "Active", startDate: today(), notes: "" };
  formModal({
    title: s ? "Edit student" : "Add student",
    html: `
      <label>Student name *<input name="studentName" required value="${esc(v.name)}"></label>
      <div class="row2"><label>Parent / guardian<input name="parentName" value="${esc(v.parentName)}"></label>
      <label>Parent contact<input name="parentContact" inputmode="tel" value="${esc(v.parentContact)}"></label></div>
      <div class="row2"><label>Email<input type="email" name="email" value="${esc(v.email)}"></label>
      <label>School level<input name="level" placeholder="e.g. Form 3" value="${esc(v.level)}"></label></div>
      <label>Subjects * (comma separated)<input name="subjects" required placeholder="Mathematics, Science" value="${esc((v.subjects || []).join(", "))}"></label>
      ${s ? "" : `<div class="row2"><label>Hourly rate (RM) *<input type="number" step="0.01" min="0.01" name="rate" required></label>
      <label>Start date *<input type="date" name="startDate" value="${esc(v.startDate)}" required></label></div>`}
      <label>Status<select name="status"><option>Active</option><option ${v.status === "Inactive" ? "selected" : ""}>Inactive</option></select></label>
      <label>Notes<textarea name="notes">${esc(v.notes)}</textarea></label>`,
    onSubmit: async (d, close) => {
      const subjects = d.subjects.split(",").map(x => x.trim()).filter(Boolean);
      if (!subjects.length) throw new Error("Add at least one subject.");
      const data = { name: d.studentName.trim(), parentName: d.parentName, parentContact: d.parentContact, email: d.email, level: d.level, subjects, status: d.status, notes: d.notes };
      if (s) { await updateDoc(ref("students", s.id), data); audit("student.update", s.id); }
      else {
        const rate = Number(d.rate);
        if (!(rate > 0)) throw new Error("Enter a valid hourly rate.");
        const now = new Date().toISOString(), sref = doc(col("students")), b = writeBatch(db);
        b.set(sref, { ...data, startDate: d.startDate, createdAt: now });
        b.set(doc(col("rates")), { studentId: sref.id, rate, from: d.startDate, createdAt: now }); // first entry in the pricing history
        await b.commit(); audit("student.create", sref.id);
      }
      close(); toast("Student saved"); done();
    }
  });
}

// ---------- Directory ----------
async function directory(el) {
  let students = [], rates = [];
  el.innerHTML = `
    <div class="bar"><h2>Students</h2><button class="btn" data-act="add">+ Add student</button></div>
    <div class="card filters">
      <label>Search name<input id="q" placeholder="Name…"></label>
      <label>Subject<input id="qs" placeholder="e.g. Maths"></label>
      <label>Status<select id="qst"><option value="">All</option><option>Active</option><option>Inactive</option></select></label>
    </div><div id="tbl"></div>`;
  const draw = () => {
    const q = $("#q", el).value.toLowerCase(), qs = $("#qs", el).value.toLowerCase(), st = $("#qst", el).value;
    const rows = [...students].sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""))
      .map((s, i) => ({ s, no: "S" + String(i + 1).padStart(3, "0") }))
      .filter(({ s }) => s.name.toLowerCase().includes(q) && (s.subjects || []).join(" ").toLowerCase().includes(qs) && (!st || s.status === st))
      .map(({ s, no }) => [no, esc(s.name), esc((s.subjects || []).join(", ")), esc(s.level || "–"), money(currentRate(rates, s.id)), badge(s.status),
        `<a class="btn sm ghost" href="#/students/${s.id}">Open</a>`]);
    $("#tbl", el).innerHTML = table(["ID", "Student", "Subject", "Level", "Rate / hour", "Status", ""], rows);
  };
  const load = async () => { [students, rates] = await Promise.all([list("students"), list("rates")]); draw(); };
  el.addEventListener("input", e => { if (e.target.closest(".filters")) draw(); });
  onAct(el, { add: () => openStudentForm(null, load) });
  await load();
}

// ---------- Profile ----------
async function profile(el, id) {
  const s = await get("students", id);
  if (!s) { el.innerHTML = '<div class="card">Student not found. <a href="#/students">Back</a></div>'; return; }
  const [rates, lessons, invoices, payments] = await Promise.all([list("rates"), list("lessons"), list("invoices"), list("payments")]);
  const myRates = rates.filter(r => r.studentId === id).sort((a, b) => a.from.localeCompare(b.from));
  const myLessons = lessons.filter(l => l.studentId === id).sort((a, b) => b.start.localeCompare(a.start));
  const myInv = invoices.filter(i => i.studentId === id).sort((a, b) => b.month.localeCompare(a.month));
  const myPay = payments.filter(p => p.studentId === id).sort((a, b) => b.date.localeCompare(a.date));
  const live = myInv.filter(i => LIVE.includes(i.status));
  const reload = () => profile(el, id);

  el.innerHTML = `
    <div class="bar"><div><a href="#/students" class="muted">← Students</a><h2>${esc(s.name)} ${badge(s.status)}</h2></div>
      <div><button class="btn ghost" data-act="edit">Edit</button> <button class="btn" data-act="rate">Change rate</button></div></div>
    <div class="tabs">${["overview", "lessons", "calendar", "invoices", "payments"].map(t => `<button data-act="tab" data-id="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join("")}</div>
    <div id="tab"></div>`;

  const tabs = {
    overview: () => `
      <div class="cards">
        <div class="stat"><span>Current hourly rate</span><b>${money(currentRate(rates, id))}</b></div>
        <div class="stat"><span>Completed hours</span><b>${sum(myLessons.filter(l => l.status === "Completed"), l => l.hours).toFixed(2)}</b></div>
        <div class="stat"><span>Total fees generated</span><b>${money(sum(live, i => i.total))}</b></div>
        <div class="stat accent"><span>Outstanding balance</span><b>${money(sum(live, i => i.total - (i.paid || 0)))}</b></div>
      </div>
      <div class="grid2">
        <div class="card"><h3>Student</h3><dl class="kv"><dt>Subjects</dt><dd>${esc((s.subjects || []).join(", "))}</dd><dt>School level</dt><dd>${esc(s.level || "–")}</dd><dt>Start date</dt><dd>${fmtDate(s.startDate)}</dd><dt>Email</dt><dd>${esc(s.email || "–")}</dd><dt>Notes</dt><dd>${esc(s.notes || "–")}</dd></dl></div>
        <div class="card"><h3>Parent / guardian</h3><dl class="kv"><dt>Name</dt><dd>${esc(s.parentName || "–")}</dd><dt>Contact</dt><dd>${esc(s.parentContact || "–")}</dd></dl></div>
      </div>
      <h3>Rate history</h3>${table(["From", "Until", "Rate / hour"], myRates.map((r, i) => [fmtDate(r.from), myRates[i + 1] ? fmtDate(addDays(myRates[i + 1].from, -1)) : "Present", money(r.rate)]))}`,
    lessons: () => table(["Date", "Subject", "Hours", "Rate", "Fee", "Status"], myLessons.map(l => [fmtDate(l.start), esc(l.subject), l.status === "Completed" ? l.hours.toFixed(2) : "–", money(l.rate), l.status === "Completed" ? money(l.fee) : "–", badge(l.status)])),
    invoices: () => table(["Invoice", "Month", "Total", "Paid", "Status"], myInv.map(i => [esc(i.number), esc(i.month), money(i.total), money(i.paid || 0), badge(i.status)])),
    payments: () => table(["Date", "Invoice", "Amount", "Method", "Reference"], myPay.map(p => [fmtDate(p.date), esc(p.invoiceNumber), money(p.amount), esc(p.pmethod), esc(p.reference || "–")]))
  };
  const show = t => {
    el.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.id === t));
    const box = $("#tab", el);
    if (t === "calendar") mountCalendar(box, { studentId: id }); else box.innerHTML = tabs[t]();
  };

  onAct(el, {
    tab: t => show(t),
    edit: () => openStudentForm(s, reload),
    rate: () => formModal({
      title: "Change hourly rate",
      html: `<p class="muted">Current: ${money(currentRate(rates, id))}/hour. Lessons before the new date keep their old rate.</p>
        <label>New rate (RM / hour)<input type="number" step="0.01" min="0.01" name="rate" required></label>
        <label>Effective from<input type="date" name="from" value="${today()}" required></label>`,
      onSubmit: async (d, close) => {
        const rate = Number(d.rate);
        if (!(rate > 0)) throw new Error("Enter a valid rate.");
        if (myRates.some(r => r.from === d.from)) throw new Error("A rate already starts on that date.");
        if (!confirm(`Set ${money(rate)}/hour from ${fmtDate(d.from)}?`)) return;
        await setDoc(doc(col("rates")), { studentId: id, rate, from: d.from, createdAt: new Date().toISOString() });
        audit("rate.change", `${id} → ${rate} from ${d.from}`); close(); toast("Rate added to history"); reload();
      }
    })
  });
  show("overview");
}
