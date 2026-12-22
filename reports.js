// reports.js – teaching + financial reports with filters, CSV export and PDF (via print)
import { list } from "./lib.js";
import { $, esc, money, round2, sum, today, monthName, fmtDate, table, onAct, LIVE, download, toCSV, printHTML } from "./util.js";

export async function render(el) {
  const [lessons, invoices, payments, students] = await Promise.all([list("lessons"), list("invoices"), list("payments"), list("students")]);
  const subjects = [...new Set(students.flatMap(s => s.subjects || []))];
  const y = today().slice(0, 4);
  el.innerHTML = `
    <div class="bar"><h2>Reports</h2><div><button class="btn ghost" data-act="csv">Export CSV</button> <button class="btn ghost" data-act="pdf">Print / Save as PDF</button></div></div>
    <div class="card filters">
      <label>From<input type="date" id="rf" value="${y}-01-01"></label><label>To<input type="date" id="rt" value="${y}-12-31"></label>
      <label>Student<select id="rs"><option value="">All</option>${students.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select></label>
      <label>Subject<select id="rj"><option value="">All</option>${subjects.map(s => `<option>${esc(s)}</option>`).join("")}</select></label>
    </div><div id="rep"></div>`;

  let sections = [];
  const group = (arr, keyOf, valOf) => { const m = {}; arr.forEach(x => { const k = keyOf(x); m[k] = round2((m[k] || 0) + valOf(x)); }); return Object.entries(m).sort(); };

  const build = () => {
    const from = $("#rf", el).value, to = $("#rt", el).value, sid = $("#rs", el).value, subj = $("#rj", el).value;
    const inR = d => (!from || d >= from) && (!to || d <= to);
    const done = lessons.filter(l => l.status === "Completed" && inR(l.start.slice(0, 10)) && (!sid || l.studentId === sid) && (!subj || l.subject === subj));
    const inv = invoices.filter(i => LIVE.includes(i.status) && (!from || i.month >= from.slice(0, 7)) && (!to || i.month <= to.slice(0, 7)) && (!sid || i.studentId === sid));
    const pay = payments.filter(p => inR(p.date) && (!sid || p.studentId === sid));
    const months = [...new Set([...inv.map(i => i.month), ...pay.map(p => p.date.slice(0, 7))])].sort();
    sections = [
      { title: "Monthly teaching hours", heads: ["Month", "Hours"], rows: group(done, l => l.start.slice(0, 7), l => l.hours).map(([k, v]) => [monthName(k), v.toFixed(2)]) },
      { title: "Teaching hours by student", heads: ["Student", "Hours"], rows: group(done, l => l.studentName, l => l.hours).map(([k, v]) => [k, v.toFixed(2)]) },
      { title: "Teaching hours by subject", heads: ["Subject", "Hours"], rows: group(done, l => l.subject, l => l.hours).map(([k, v]) => [k, v.toFixed(2)]) },
      { title: "Fees generated (invoiced)", heads: ["Billing month", "Fees"], rows: group(inv, i => i.month, i => i.total).map(([k, v]) => [monthName(k), money(v)]) },
      { title: "Payments collected", heads: ["Month", "Payments"], rows: group(pay, p => p.date.slice(0, 7), p => p.amount).map(([k, v]) => [monthName(k), money(v)]) },
      { title: "Outstanding invoices", heads: ["Invoice", "Student", "Month", "Total", "Paid", "Balance"],
        rows: inv.filter(i => i.total - (i.paid || 0) > 0).map(i => [i.number, i.studentName, monthName(i.month), money(i.total), money(i.paid || 0), money(round2(i.total - (i.paid || 0)))]) },
      { title: "Monthly financial summary", heads: ["Month", "Fees generated", "Payments received", "Unpaid on that month’s invoices"],
        rows: months.map(m => [monthName(m), money(sum(inv.filter(i => i.month === m), i => i.total)), money(sum(pay.filter(p => p.date.slice(0, 7) === m), p => p.amount)),
          money(sum(inv.filter(i => i.month === m), i => i.total - (i.paid || 0)))]) }
    ];
    $("#rep", el).innerHTML = sections.map(s => `<h3>${s.title}</h3>${table(s.heads, s.rows.map(r => r.map(esc)))}`).join("");
  };

  el.addEventListener("input", e => { if (e.target.closest(".filters")) build(); });
  onAct(el, {
    csv: () => download(`tutorly-report-${today()}.csv`, toCSV(sections.flatMap(s => [[s.title], s.heads, ...s.rows, []])), "text/csv"),
    pdf: () => printHTML(`<h2>Tutorly report – ${fmtDate(today())}</h2>${$("#rep", el).innerHTML}`)
  });
  build();
}
