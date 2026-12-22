// calendar.js – FullCalendar (day / week / month) with filters
import { list } from "./lib.js";
import { $, esc, pad, minutesBetween } from "./util.js";
import { openLessonForm, openLessonView } from "./lessons.js";

const COLORS = { Scheduled: "#71866B", Completed: "#4a78b5", Cancelled: "#C98269", Rescheduled: "#8d8d8d" };

export async function render(el) { await mountCalendar(el); }

// Reused by the student profile "Calendar" tab (pass studentId to lock it to one student)
export async function mountCalendar(box, { studentId = null } = {}) {
  let lessons = await list("lessons");
  const students = await list("students");
  const subjects = [...new Set(students.flatMap(s => s.subjects || []))];
  box.innerHTML = `
    <div class="card filters">
      ${studentId ? "" : `<label>Student<select id="cs"><option value="">All</option>${students.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select></label>`}
      <label>Subject<select id="cj"><option value="">All</option>${subjects.map(s => `<option>${esc(s)}</option>`).join("")}</select></label>
      <label>Status<select id="cst"><option value="">All</option><option>Scheduled</option><option>Completed</option><option>Cancelled</option><option>Rescheduled</option></select></label>
    </div>
    <div class="card"><div id="cal"></div></div>`;

  const visible = () => {
    const s = studentId || $("#cs", box)?.value, j = $("#cj", box).value, st = $("#cst", box).value;
    return lessons.filter(l => (!s || l.studentId === s) && (!j || l.subject === j) && (!st || l.status === st));
  };
  const reload = async () => { lessons = await list("lessons"); cal.refetchEvents(); };

  const cal = new FullCalendar.Calendar($("#cal", box), {
    initialView: window.innerWidth < 700 ? "timeGridDay" : "timeGridWeek",
    headerToolbar: { left: "prev,next today", center: "title", right: "dayGridMonth,timeGridWeek,timeGridDay" },
    buttonText: { today: "Today", month: "Month", week: "Week", day: "Day" },
    height: "auto", nowIndicator: true, firstDay: 1, slotMinTime: "07:00:00", slotMaxTime: "23:00:00", allDaySlot: false,
    events: (info, ok) => ok(visible().map(l => ({
      id: l.id, start: l.start, end: l.end,
      // status is written in the title so colour is never the only clue
      title: `${l.studentName} · ${l.subject} · ${(minutesBetween(l.start, l.end) / 60).toFixed(1)}h · ${l.status}`,
      backgroundColor: COLORS[l.status], borderColor: COLORS[l.status], textColor: "#fff"
    }))),
    dateClick: i => {
      const t = i.dateStr.length > 10 ? i.dateStr.slice(11, 16) : "16:00";
      const h = Number(t.slice(0, 2));
      openLessonForm(null, { date: i.dateStr.slice(0, 10), start: t, end: `${pad(Math.min(h + 1, 23))}:${t.slice(3)}` }, reload);
    },
    eventClick: i => openLessonView(lessons.find(l => l.id === i.event.id), reload)
  });
  cal.render();
  box.addEventListener("change", e => { if (e.target.closest(".filters")) cal.refetchEvents(); });
}
