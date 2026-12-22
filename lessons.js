// lessons.js – Lessons directory + the whole lesson workflow
import { list, ref, col, db, doc, setDoc, updateDoc, deleteDoc, writeBatch, audit } from "./lib.js";
import { $, esc, money, billHours, billFee, fmtStamp, today, thisMonth, minutesBetween, fmtDate, fmtTime, badge, table, onAct, formModal, toast, rateFor } from "./util.js";

const nowISO = () => new Date().toISOString();

// ---------- Schedule / edit a lesson ----------
export async function openLessonForm(lesson, prefill = {}, done = () => {}) {
  const [students, rates, lessons] = await Promise.all([list("students"), list("rates"), list("lessons")]);
  if (lesson && lesson.invoiceId) { toast("Invoiced lessons cannot be edited."); return; }
  const v = lesson
    ? { studentId: lesson.studentId, subject: lesson.subject, date: lesson.start.slice(0, 10), start: fmtTime(lesson.start), end: fmtTime(lesson.end), notes: lesson.notes || "" }
    : { studentId: "", subject: "", date: today(), start: "16:00", end: "17:00", notes: "", ...prefill };
  const usable = students.filter(s => s.status === "Active" || s.id === v.studentId);

  formModal({
    title: lesson ? "Edit scheduled lesson" : "Schedule lesson",
    html: `
      <label>Student *<select name="studentId" required><option value="">Select…</option>${usable.map(s => `<option value="${s.id}" ${s.id === v.studentId ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>
      <label>Subject *<select name="subject" required></select></label>
      <label>Date *<input type="date" name="date" value="${esc(v.date)}" required></label>
      <div class="row2"><label>Start *<input type="time" name="start" value="${esc(v.start)}" required></label><label>End *<input type="time" name="end" value="${esc(v.end)}" required></label></div>
      <p class="muted" id="rateInfo"></p>
      <label class="chk"><input type="checkbox" name="override"> Override hourly rate for this lesson</label>
      <label id="ovBox" hidden>Override rate (RM/hour)<input type="number" step="0.01" min="0.01" name="ovRate"></label>
      <label>Status<input value="Scheduled" disabled></label>
      <label>Notes<textarea name="notes">${esc(v.notes)}</textarea></label>`,
    onOpen: f => {
      const fill = () => {
        const s = students.find(x => x.id === f.studentId.value);
        f.subject.innerHTML = (s?.subjects || []).map(x => `<option ${x === v.subject ? "selected" : ""}>${esc(x)}</option>`).join("");
        info();
      };
      const info = () => {
        const r = rateFor(rates, f.studentId.value, f.date.value);
        const m = minutesBetween(`${f.date.value}T${f.start.value}`, `${f.date.value}T${f.end.value}`);
        $("#rateInfo", f).textContent = !f.studentId.value ? "" : (r == null ? "⚠ No rate is set for this student on this date." : `Rate ${money(r)}/hour · scheduled ${m > 0 ? (m / 60).toFixed(2) : "–"} h`);
      };
      f.studentId.onchange = fill; f.date.onchange = f.start.onchange = f.end.onchange = info;
      f.override.onchange = () => { $("#ovBox", f).hidden = !f.override.checked; };
      fill();
    },
    onSubmit: async (d, close) => {
      const start = `${d.date}T${d.start}`, end = `${d.date}T${d.end}`;
      if (minutesBetween(start, end) <= 0) throw new Error("End time must be later than start time.");
      let rate = rateFor(rates, d.studentId, d.date);
      if (d.override) {
        const o = Number(d.ovRate);
        if (!(o > 0)) throw new Error("Enter a valid override rate.");
        if (!confirm(`Use RM${o.toFixed(2)}/hour instead of the standard rate for this lesson?`)) return;
        rate = o;
      }
      if (rate == null) throw new Error("No hourly rate is set for this student on that date.");
      const clash = lessons.find(l => l.id !== lesson?.id && ["Scheduled", "Completed"].includes(l.status) && l.start < end && start < l.end);
      if (clash && !confirm(`This overlaps with ${clash.studentName} (${fmtTime(clash.start)}–${fmtTime(clash.end)}). Save anyway?`)) return;
      const s = students.find(x => x.id === d.studentId);
      const data = { studentId: s.id, studentName: s.name, subject: d.subject, start, end, rate, rateOverride: !!d.override, notes: d.notes, status: "Scheduled", invoiceId: null };
      if (lesson) { await updateDoc(ref("lessons", lesson.id), data); audit("lesson.edit", lesson.id); }
      else { await setDoc(doc(col("lessons")), { ...data, createdAt: nowISO() }); }
      close(); toast("Lesson saved"); done();
    }
  });
}

// ---------- Mark completed ----------
export async function openComplete(l, done = () => {}) {
  const rates = await list("rates");
  const date = l.start.slice(0, 10);
  const std = l.rateOverride ? l.rate : (rateFor(rates, l.studentId, date) ?? l.rate);
  formModal({
    title: `Complete lesson – ${l.studentName}`, submitText: "Confirm completed",
    html: `<p class="muted">${fmtDate(date)} · scheduled ${fmtTime(l.start)}–${fmtTime(l.end)} · ${esc(l.subject)}</p>
      <div class="row2"><label>Actual start<input type="time" name="aStart" value="${fmtTime(l.start)}" required></label><label>Actual end<input type="time" name="aEnd" value="${fmtTime(l.end)}" required></label></div>
      <label>Applied hourly rate (RM)<input type="number" step="0.01" min="0.01" name="rate" value="${std}" required></label>
      <label>Completion notes<textarea name="cnotes"></textarea></label>`,
    onSubmit: async (d, close) => {
      const as = `${date}T${d.aStart}`, ae = `${date}T${d.aEnd}`;
      const mins = minutesBetween(as, ae);
      if (mins <= 0) throw new Error("Actual end must be later than actual start.");
      const rate = Number(d.rate);
      if (!(rate > 0)) throw new Error("Enter a valid rate.");
      const hours = billHours(mins), fee = billFee(mins, rate);
      if (!confirm(`${hours.toFixed(2)} h × RM${rate.toFixed(2)} = ${money(fee)}.\nMark this lesson completed?`)) return;
      await updateDoc(ref("lessons", l.id), { status: "Completed", actualStart: as, actualEnd: ae, minutes: mins, hours, rate, fee, completionNotes: d.cnotes, completedAt: nowISO() });
      audit("lesson.complete", l.id); close(); toast("Lesson completed"); done();
    }
  });
}

// ---------- Reschedule: original kept as "Rescheduled", a NEW Scheduled lesson is created ----------
export function openReschedule(l, done = () => {}) {
  formModal({
    title: "Reschedule lesson", submitText: "Reschedule",
    html: `<p class="muted">${esc(l.studentName)} · ${esc(l.subject)} · was ${fmtDate(l.start)} ${fmtTime(l.start)}–${fmtTime(l.end)}</p>
      <label>New date<input type="date" name="date" value="${l.start.slice(0, 10)}" required></label>
      <div class="row2"><label>Start<input type="time" name="start" value="${fmtTime(l.start)}" required></label><label>End<input type="time" name="end" value="${fmtTime(l.end)}" required></label></div>`,
    onSubmit: async (d, close) => {
      const start = `${d.date}T${d.start}`, end = `${d.date}T${d.end}`;
      if (minutesBetween(start, end) <= 0) throw new Error("End time must be later than start time.");
      const b = writeBatch(db);
      b.update(ref("lessons", l.id), { status: "Rescheduled", rescheduledAt: nowISO() });
      b.set(doc(col("lessons")), { studentId: l.studentId, studentName: l.studentName, subject: l.subject, start, end, rate: l.rate, rateOverride: !!l.rateOverride, notes: l.notes || "", status: "Scheduled", invoiceId: null, rescheduledFrom: l.id, createdAt: nowISO() });
      await b.commit(); audit("lesson.reschedule", l.id); close(); toast("Rescheduled"); done();
    }
  });
}

// ---------- Lesson details + action buttons ----------
export function openLessonView(l, done = () => {}) {
  const acts = l.status === "Scheduled" ? [["edit", "Edit"], ["complete", "Mark completed"], ["resched", "Reschedule"], ["cancel", "Cancel lesson"], ["delete", "Delete (entered by mistake)"]] : [];
  formModal({
    title: "Lesson", cancelText: "Close",
    html: `<dl class="kv">
      <dt>Student</dt><dd>${esc(l.studentName)}</dd><dt>Subject</dt><dd>${esc(l.subject)}</dd>
      <dt>Date</dt><dd>${fmtDate(l.start)} · ${fmtTime(l.start)}–${fmtTime(l.end)}</dd>
      <dt>Status</dt><dd>${badge(l.status)} ${l.invoiceId ? "· invoiced" : ""}</dd>
      <dt>Rate</dt><dd>${money(l.rate)}/hour${l.rateOverride ? " (override)" : ""}</dd>
      ${l.status === "Completed" ? `<dt>Actual</dt><dd>${fmtTime(l.actualStart)}–${fmtTime(l.actualEnd)} · ${l.hours.toFixed(2)} h</dd><dt>Fee</dt><dd><b>${money(l.fee)}</b></dd>` : ""}
      <dt>Notes</dt><dd>${esc(l.notes || "–")} ${esc(l.completionNotes || "")}</dd>
      <dt>History</dt><dd>Created ${fmtStamp(l.createdAt)}${l.completedAt ? `<br>Completed ${fmtStamp(l.completedAt)}` : ""}${l.rescheduledAt ? `<br>Rescheduled ${fmtStamp(l.rescheduledAt)}` : ""}${l.cancelledAt ? `<br>Cancelled ${fmtStamp(l.cancelledAt)}` : ""}${l.rescheduledFrom ? "<br>Created by rescheduling an earlier lesson" : ""}</dd></dl>
      <div class="acts">${acts.map(([a, t]) => `<button type="button" class="btn sm ${["cancel", "delete"].includes(a) ? "warn" : ""}" data-act="${a}">${t}</button>`).join("")}</div>`,
    onOpen: (f, close) => onAct(f, {
      edit: () => { close(); openLessonForm(l, {}, done); },
      complete: () => { close(); openComplete(l, done); },
      resched: () => { close(); openReschedule(l, done); },
      delete: async () => {
        if (!confirm("Delete this lesson permanently?\nUse Cancel instead if it was a real booking that fell through.")) return;
        await deleteDoc(ref("lessons", l.id));
        audit("lesson.delete", l.id); close(); toast("Lesson deleted"); done();
      },
      cancel: async () => {
        if (!confirm("Cancel this lesson? It will not be billed.")) return;
        await updateDoc(ref("lessons", l.id), { status: "Cancelled", cancelledAt: nowISO() });
        audit("lesson.cancel", l.id); close(); toast("Lesson cancelled"); done();
      }
    })
  });
}

// ---------- Lessons page ----------
export async function render(el) {
  let lessons = [];
  const students = await list("students");
  const subjects = [...new Set(students.flatMap(s => s.subjects || []))];
  el.innerHTML = `
    <div class="bar"><h2>Lessons</h2><button class="btn" data-act="add">+ Schedule lesson</button></div>
    <div class="card filters">
      <label>Billing month<input type="month" id="fm" value="${thisMonth()}"></label>
      <label>From<input type="date" id="ff"></label><label>To<input type="date" id="ft"></label>
      <label>Student<select id="fs"><option value="">All</option>${students.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select></label>
      <label>Subject<select id="fj"><option value="">All</option>${subjects.map(s => `<option>${esc(s)}</option>`).join("")}</select></label>
      <label>Status<select id="fst"><option value="">All</option><option>Scheduled</option><option>Completed</option><option>Cancelled</option><option>Rescheduled</option></select></label>
    </div><div id="tbl"></div>`;
  const draw = () => {
    const m = $("#fm", el).value, f = $("#ff", el).value, t = $("#ft", el).value, s = $("#fs", el).value, j = $("#fj", el).value, st = $("#fst", el).value;
    const rows = lessons.filter(l => {
      const d = l.start.slice(0, 10);
      if (f || t) { if (f && d < f) return false; if (t && d > t) return false; } else if (m && d.slice(0, 7) !== m) return false;
      return (!s || l.studentId === s) && (!j || l.subject === j) && (!st || l.status === st);
    }).sort((a, b) => b.start.localeCompare(a.start)).map(l => [
      fmtDate(l.start), esc(l.studentName), esc(l.subject),
      l.status === "Completed" ? l.hours.toFixed(2) : "–", money(l.rate), l.status === "Completed" ? money(l.fee) : "–",
      badge(l.status), `<button class="btn sm ghost" data-act="view" data-id="${l.id}">Open</button>`]);
    $("#tbl", el).innerHTML = table(["Date", "Student", "Subject", "Hours", "Rate", "Fee", "Status", ""], rows);
  };
  const load = async () => { lessons = await list("lessons"); draw(); };
  el.addEventListener("input", e => { if (e.target.closest(".filters")) draw(); });
  onAct(el, { add: () => openLessonForm(null, {}, load), view: id => openLessonView(lessons.find(l => l.id === id), load) });
  await load();
}
