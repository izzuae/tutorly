// dashboard.js – summary cards, today's schedule, upcoming lessons, quick actions
import { list } from "./lib.js";
import { $, esc, money, sum, today, thisMonth, addDays, fmtTime, fmtDate, minutesBetween, monthName, badge, table, onAct, LIVE } from "./util.js";
import { openStudentForm } from "./students.js";
import { openLessonForm } from "./lessons.js";
import { openGenerate } from "./invoices.js";

export async function render(el) {
  const [students, lessons, invoices, payments] = await Promise.all([list("students"), list("lessons"), list("invoices"), list("payments")]);
  const month = $("#dm", el)?.value || thisMonth();
  const live = invoices.filter(i => LIVE.includes(i.status));
  const inMonth = lessons.filter(l => l.start.slice(0, 7) === month);
  const t = today(), byStart = (a, b) => a.start.localeCompare(b.start);
  const row = l => [esc(l.studentName), esc(l.subject), `${fmtTime(l.start)}–${fmtTime(l.end)}`, (minutesBetween(l.start, l.end) / 60).toFixed(1) + " h", badge(l.status)];
  const fees = sum(live.filter(i => i.month === month), i => i.total);
  const received = sum(payments.filter(p => p.date.slice(0, 7) === month), p => p.amount);
  const outstanding = sum(live, i => i.total - (i.paid || 0));

  el.innerHTML = `
    <div class="bar"><div><h2>Overview</h2><span class="muted">${monthName(month)}</span></div><label style="margin:0">Month<input type="month" id="dm" value="${esc(month)}"></label></div>
    <div class="cards">
      <div class="stat"><span>Active students</span><b>${students.filter(s => s.status === "Active").length}</b></div>
      <div class="stat"><span>Lessons this month</span><b>${inMonth.filter(l => ["Scheduled", "Completed"].includes(l.status)).length}</b></div>
      <div class="stat"><span>Completed hours</span><b>${sum(inMonth.filter(l => l.status === "Completed"), l => l.hours).toFixed(2)}</b></div>
      <div class="stat"><span>Fees generated</span><b>${money(fees)}</b></div>
      <div class="stat"><span>Payments received</span><b>${money(received)}</b></div>
      <div class="stat accent"><span>Outstanding (all invoices)</span><b>${money(outstanding)}</b></div>
    </div>
    <div class="card"><h3>Quick actions</h3><div class="acts">
      <button class="btn" data-act="addStudent">+ Add student</button><button class="btn" data-act="addLesson">+ Schedule lesson</button>
      <a class="btn ghost" href="#/calendar">View calendar</a><button class="btn ghost" data-act="gen">Generate invoice</button></div></div>
    <h3>Today’s schedule</h3>${table(["Student", "Subject", "Time", "Duration", "Status"], lessons.filter(l => l.start.slice(0, 10) === t).sort(byStart).map(row))}
    <h3>Upcoming (next 7 days)</h3>${table(["Student", "Subject", "Time", "Duration", "Status"],
      lessons.filter(l => l.status === "Scheduled" && l.start.slice(0, 10) > t && l.start.slice(0, 10) <= addDays(t, 7)).sort(byStart).map(l => [fmtDate(l.start) + "<br>" + esc(l.studentName), ...row(l).slice(1)]))}`;

  $("#dm", el).onchange = () => render(el);
  onAct(el, { addStudent: () => openStudentForm(null, () => render(el)), addLesson: () => openLessonForm(null, {}, () => render(el)), gen: () => openGenerate(() => render(el)) });
}
