// payments.js – payment history + recording (full / partial / multiple payments)
import { list, ref, col, db, doc, runTransaction, audit } from "./lib.js";
import { $, esc, money, round2, today, fmtDate, table, onAct, formModal, toast } from "./util.js";

export async function render(el) {
  let payments = [];
  el.innerHTML = `<div class="bar"><h2>Payments</h2><button class="btn" data-act="add">+ Record payment</button></div><div id="tbl"></div>`;
  const draw = () => {
    const rows = [...payments].sort((a, b) => b.date.localeCompare(a.date)).map(p =>
      [fmtDate(p.date), esc(p.studentName), esc(p.invoiceNumber), money(p.amount), esc(p.pmethod), esc(p.reference || "–")]);
    $("#tbl", el).innerHTML = table(["Date", "Student", "Invoice", "Amount", "Method", "Reference"], rows);
  };
  const load = async () => { payments = await list("payments"); draw(); };
  onAct(el, { add: () => openPayment(null, load) });
  await load();
}

export async function openPayment(invoiceId, done = () => {}) {
  const invoices = (await list("invoices")).filter(i => ["Issued", "Partially Paid"].includes(i.status));
  if (!invoices.length) { toast("No issued invoices with a balance."); return; }
  formModal({
    title: "Record payment", submitText: "Save payment",
    html: `
      <label>Invoice<select name="invoiceId" required>${invoices.map(i =>
        `<option value="${i.id}" ${i.id === invoiceId ? "selected" : ""}>${esc(i.number)} – ${esc(i.studentName)} – balance ${money(round2(i.total - (i.paid || 0)))}</option>`).join("")}</select></label>
      <div class="row2"><label>Amount (RM)<input type="number" step="0.01" min="0.01" name="amount" required></label>
      <label>Payment date<input type="date" name="date" value="${today()}" required></label></div>
      <label>Method<select name="pmethod"><option>Cash</option><option>Bank transfer</option><option>DuitNow</option><option>Other</option></select></label>
      <label>Transaction reference<input name="reference"></label>
      <label>Notes<textarea name="notes"></textarea></label>`,
    onSubmit: async (d, close) => {
      const amount = round2(d.amount);
      if (!(amount > 0)) throw new Error("Amount must be more than zero.");
      // A transaction reads + writes together, so two taps can never overpay an invoice.
      await runTransaction(db, async tx => {
        const iref = ref("invoices", d.invoiceId), snap = await tx.get(iref);
        if (!snap.exists()) throw new Error("Invoice not found.");
        const inv = snap.data();
        if (!["Issued", "Partially Paid"].includes(inv.status)) throw new Error("This invoice cannot receive payments.");
        const balance = round2(inv.total - (inv.paid || 0));
        if (amount > balance) throw new Error(`Payment is more than the balance (${money(balance)}).`);
        const paid = round2((inv.paid || 0) + amount);
        tx.set(doc(col("payments")), { invoiceId: d.invoiceId, invoiceNumber: inv.number, studentId: inv.studentId, studentName: inv.studentName,
          amount, date: d.date, pmethod: d.pmethod, reference: d.reference, notes: d.notes, createdAt: new Date().toISOString() });
        tx.update(iref, { paid, status: paid >= inv.total ? "Paid" : "Partially Paid" });
      });
      audit("payment.create", `${d.invoiceId} ${amount}`); close(); toast("Payment recorded"); done();
    }
  });
}
