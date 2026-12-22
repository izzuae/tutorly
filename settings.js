// settings.js – business profile, invoice setup, theme, account, backup export, demo data
import { auth, db, list, get, ref, doc, setDoc, deleteDoc, writeBatch, sendPasswordResetEmail, updatePassword, audit } from "./lib.js";
import { $, esc, billHours, billFee, pad, onAct, toast, download } from "./util.js";

const COLLECTIONS = ["students", "rates", "lessons", "invoices", "payments", "settings", "audit"];

export async function render(el) {
  const p = (await get("settings", "profile")) || {};
  const f = k => esc(p[k] || "");
  el.innerHTML = `
    <h2>Settings</h2>
    <form id="pf" class="card"><h3>Business profile & invoices</h3>
      <div class="row2"><label>Tutor name<input name="tutorName" value="${f("tutorName")}"></label><label>Business name (optional)<input name="businessName" value="${f("businessName")}"></label></div>
      <div class="row2"><label>Contact number<input name="phone" value="${f("phone")}"></label><label>Email<input name="email" value="${f("email")}"></label></div>
      <label>Business address<textarea name="address">${f("address")}</textarea></label>
      <div class="row2"><label>Invoice number prefix<input name="invoicePrefix" value="${esc(p.invoicePrefix || "INV")}"></label><label>Next invoice number<input value="${esc(p.nextInvoice || 1)}" disabled></label></div>
      <label>Payment instructions<textarea name="payInstructions">${f("payInstructions")}</textarea></label>
      <label>Bank account information<textarea name="bank">${f("bank")}</textarea></label>
      <button class="btn">Save settings</button></form>
    <div class="card"><h3>System</h3><p class="muted">Currency: Malaysian Ringgit (RM) · Timezone: Asia/Kuala_Lumpur</p>
      <label>Interface theme<select id="theme"><option value="light">Warm light</option><option value="dark">Dark</option></select></label></div>
    <div class="card"><h3>Account</h3><p class="muted">Signed in as ${esc(auth.currentUser.email)}</p>
      <div class="row2"><label>New password (min 6)<input type="password" id="np" autocomplete="new-password"></label></div>
      <div class="acts"><button class="btn" data-act="pw">Change password</button><button class="btn ghost" data-act="reset">Email me a reset link</button></div></div>
    <div class="card"><h3>Data management</h3><p class="muted">Download a full backup (JSON) regularly and keep it in iCloud / Google Drive.</p>
      <div class="acts"><button class="btn" data-act="export">Export all data</button></div></div>
    <div class="card"><h3>Practice with demo data</h3><p class="muted">Adds Ali, Sarah and Adam with the December 2026 lessons from the spec (total RM405). Remove it before real use.</p>
      <div class="acts"><button class="btn" data-act="demo">Load demo data</button><button class="btn warn" data-act="undemo">Remove demo data</button></div></div>`;

  $("#theme", el).value = localStorage.getItem("theme") || "light";
  $("#theme", el).onchange = e => { localStorage.setItem("theme", e.target.value); document.documentElement.dataset.theme = e.target.value; };
  $("#pf", el).addEventListener("submit", async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    d.invoicePrefix = (d.invoicePrefix || "INV").replace(/[^A-Za-z0-9-]/g, "").slice(0, 10) || "INV";   // prefix goes into invoice numbers: letters, digits, dash only
    await setDoc(ref("settings", "profile"), d, { merge: true });   // merge keeps the invoice counter safe
    audit("settings.save"); toast("Settings saved");
  });

  onAct(el, {
    pw: async () => {
      const v = $("#np", el).value;
      if (v.length < 6) { toast("Password needs at least 6 characters."); return; }
      try { await updatePassword(auth.currentUser, v); toast("Password changed"); }
      catch (e) { toast(e.code === "auth/requires-recent-login" ? "Log out, log in again, then retry." : e.message); }
    },
    reset: async () => { await sendPasswordResetEmail(auth, auth.currentUser.email); toast("Reset email sent"); },
    export: async () => {
      const out = {};
      for (const c of COLLECTIONS) out[c] = await list(c);
      download(`tutorly-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(out, null, 2), "application/json");
    },
    demo: async () => { await loadDemo(); toast("Demo data loaded"); },
    undemo: async () => {
      if (!confirm("Remove ALL demo students, lessons, invoices and payments?")) return;
      const r = await removeDemo();
      toast(r.failed ? `Removed ${r.removed}; ${r.failed} could not be removed – publish the latest rules, then try again.` : `Demo data removed (${r.removed} items).`);
    }
  });
}

async function loadDemo() {
  const now = new Date().toISOString(), b = writeBatch(db);
  const people = [["ali", "Ali", 40, [["2026-12-02", 90], ["2026-12-09", 120]]], ["sarah", "Sarah", 50, [["2026-12-03", 120], ["2026-12-10", 90]]], ["adam", "Adam", 45, [["2026-12-05", 120]]]];
  people.forEach(([k, name, rate, ls]) => {
    b.set(ref("students", `demo-${k}`), { name: `${name} (demo)`, parentName: "Parent", parentContact: "", email: "", level: "Form 3", subjects: ["Mathematics"], status: "Active", startDate: "2026-12-01", notes: "", createdAt: now });
    b.set(ref("rates", `demo-${k}-r`), { studentId: `demo-${k}`, rate, from: "2026-12-01", createdAt: now });
    ls.forEach(([d, m], i) => {
      const start = `${d}T16:00`, e = 16 * 60 + m, end = `${d}T${pad(Math.floor(e / 60))}:${pad(e % 60)}`;
      b.set(ref("lessons", `demo-${k}-${i}`), { studentId: `demo-${k}`, studentName: `${name} (demo)`, subject: "Mathematics", start, end, actualStart: start, actualEnd: end,
        minutes: m, hours: billHours(m), rate, fee: billFee(m, rate), status: "Completed", invoiceId: null, notes: "", createdAt: now, completedAt: now });
    });
  });
  await b.commit();
}

async function removeDemo() {
  let removed = 0, failed = 0;
  for (const c of ["lessons", "invoices", "payments", "rates", "students"]) {          // children first, students last
    const items = (await list(c)).filter(x => x.id.startsWith("demo-") || String(x.studentId || "").startsWith("demo-"));
    for (const x of items) {
      try { await deleteDoc(ref(c, x.id)); removed++; } catch (e) { failed++; console.warn("could not delete", c, x.id, e); }
    }
  }
  return { removed, failed };
}
