// util.js – small helpers used by every page (no Firebase in here)
export const $ = (s, r = document) => r.querySelector(s);
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---- money & numbers (always round to 2 decimals, per spec 9.3)
export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const money = n => "RM" + Number(n || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Billing maths in ONE place: hours are rounded to 2dp first, and the fee is hours x rate, so every invoice line can be re-checked by hand
export const billHours = mins => round2(mins / 60);
export const billFee = (mins, rate) => round2(billHours(mins) * rate);
export const sum = (arr, f) => round2(arr.reduce((t, x) => t + Number(f(x) || 0), 0));

// ---- dates. Lessons are stored as "2026-12-02T16:00" (Malaysia local time, no timezone maths needed)
export const pad = n => String(n).padStart(2, "0");
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// "today" always means today in Malaysia, whatever timezone the device is set to
export const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Kuala_Lumpur" });
export const thisMonth = () => today().slice(0, 7);
export const addDays = (s, n) => { const d = new Date(s + "T00:00:00"); d.setDate(d.getDate() + n); return ymd(d); };
export const minutesBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 60000);
const clean = s => String(s).replace(/[^0-9:\-T]/g, "");   // dates are only digits, - : T (stops stray HTML)
export const fmtTime = s => clean(String(s).slice(11, 16));
export const fmtDate = s => s ? clean(`${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`).replace(/-/g, "/") : "";
// Timestamps like issuedAt are stored in UTC; show them as the Malaysian calendar day
export const fmtStamp = iso => iso ? new Date(iso).toLocaleDateString("en-GB", { timeZone: "Asia/Kuala_Lumpur", day: "2-digit", month: "2-digit", year: "numeric" }) : "";
export const monthName = m => new Date(m + "-01T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" });

// ---- pricing history: the rate that applies on a date = latest rate whose start date is on/before it
export function rateFor(rates, studentId, date) {
  const r = rates.filter(x => x.studentId === studentId && x.from <= date).sort((a, b) => b.from.localeCompare(a.from))[0];
  return r ? r.rate : null;
}
export function currentRate(rates, studentId) {
  const mine = rates.filter(x => x.studentId === studentId).sort((a, b) => a.from.localeCompare(b.from));
  return rateFor(rates, studentId, today()) ?? (mine[0] ? mine[0].rate : 0);
}

export const LIVE = ["Issued", "Partially Paid", "Paid"]; // invoice statuses that count as real billing

export const badge = s => `<span class="badge s-${String(s).replace(/\s/g, "")}">${esc(s)}</span>`;

export const table = (heads, rows) => `<div class="tw"><table><thead><tr>${heads.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${
  rows.length ? rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${heads.length}" class="muted">Nothing here yet.</td></tr>`}</tbody></table></div>`;

// Click handling: any element with data-act="name" runs map[name](data-id).
// Calling onAct again on the same element just replaces the map.
export function onAct(el, map) {
  const first = !el._acts;
  el._acts = map;
  if (!first) return;
  el.addEventListener("click", async e => {
    const b = e.target.closest("[data-act]");
    if (!b || !el.contains(b) || !el._acts[b.dataset.act]) return;
    e.preventDefault();
    try { await el._acts[b.dataset.act](b.dataset.id, b); } catch (ex) { toast(ex.message); console.error(ex); }
  });
}

export function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove("show"), 2600);
}

// Pop-up form. onSubmit(data, close) may throw an Error -> message shows inside the pop-up.
export function formModal({ title, html, onSubmit, onOpen, submitText = "Save", cancelText = "Cancel" }) {
  const wrap = document.createElement("div");
  wrap.className = "modal-bg";
  wrap.innerHTML = `<form class="modal"><h3>${esc(title)}</h3><div>${html}</div><p class="err" hidden></p>
    <div class="mact"><button type="button" class="btn ghost" data-x>${esc(cancelText)}</button>${onSubmit ? `<button class="btn" data-ok>${esc(submitText)}</button>` : ""}</div></form>`;
  document.body.append(wrap);
  const form = wrap.querySelector("form"), err = wrap.querySelector(".err");
  const close = () => wrap.remove();
  wrap.querySelector("[data-x]").onclick = close;
  form.addEventListener("submit", async e => {
    e.preventDefault(); err.hidden = true;
    const ok = form.querySelector("[data-ok]"); ok.disabled = true;
    try { await onSubmit(Object.fromEntries(new FormData(form)), close); }
    catch (ex) { err.textContent = ex.message; err.hidden = false; console.error(ex); }
    ok.disabled = false;
  });
  if (onOpen) onOpen(form, close);
  return { form, close };
}

export function download(filename, text, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename; document.body.append(a); a.click(); a.remove();
}
export const toCSV = rows => rows.map(r => r.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
export function printHTML(html) { $("#print-area").innerHTML = html; window.print(); }
