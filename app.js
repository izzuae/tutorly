// app.js – login, sidebar navigation and page routing
import { auth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from "./lib.js";
import { $, esc } from "./util.js";

const NAV = [
  ["dashboard", "Dashboard", "▦", "Overview and daily activities"],
  ["calendar", "Calendar", "📅", "Day, week and month scheduling"],
  ["students", "Students", "👥", "Profiles, rates and student records"],
  ["lessons", "Lessons", "📖", "Scheduled and completed lessons"],
  ["invoices", "Invoices", "🧾", "Monthly billing and PDF invoices"],
  ["payments", "Payments", "💳", "Payment and outstanding balances"],
  ["reports", "Reports", "📊", "Teaching and financial analytics"],
  ["settings", "Settings", "⚙️", "Profile, appearance and configuration"]
];

$("#nav").innerHTML = NAV.map((n, i) =>
  `<a href="#/${n[0]}" data-k="${n[0]}"><i>0${i + 1}</i><span>${n[2]}</span><b>${n[1]}</b><small>${n[3]}</small></a>`).join("");

document.documentElement.dataset.theme = localStorage.getItem("theme") || "light";

async function route() {
  const [name = "dashboard", param] = location.hash.replace(/^#\//, "").split("/");
  const item = NAV.find(n => n[0] === name) || NAV[0];
  document.querySelectorAll("#nav a").forEach(a => a.classList.toggle("on", a.dataset.k === item[0]));
  $("#pagetitle").textContent = item[1];
  $("#side").classList.remove("open");
  const view = $("#view");
  view.innerHTML = '<p class="muted">Loading…</p>';
  const box = document.createElement("div");   // a fresh box per page keeps click handlers from piling up
  try {
    const page = await import(`./${item[0]}.js`);
    await page.render(box, param);
    view.innerHTML = ""; view.append(box);
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="card"><b>Something went wrong.</b><p class="err">${esc(e.message)}</p>
      <p class="muted">If it says "permission", check your Firestore rules (Guide Part 2). Then refresh.</p></div>`;
  }
}

onAuthStateChanged(auth, user => {
  $("#login").hidden = !!user;
  $("#shell").hidden = !user;
  if (user) route();
});
window.addEventListener("hashchange", () => { if (auth.currentUser) route(); });
$("#menu").onclick = () => $("#side").classList.toggle("open");
$("#logout").onclick = () => signOut(auth);

$("#loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const f = e.target; $("#loginErr").textContent = "";
  try { await signInWithEmailAndPassword(auth, f.email.value.trim(), f.password.value); }
  catch (err) {
    console.error(err);
    $("#loginErr").textContent = err.code === "auth/invalid-api-key" || err.code === "auth/configuration-not-found"
      ? "Firebase config is wrong – check firebase-config.js." : "Wrong email or password.";
  }
});
