// lib.js – connects to Firebase and gives every page simple data helpers
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, updatePassword }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, runTransaction, writeBatch }
  from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
// No popup/redirect resolver: we only use email+password, so no extra Google scripts or iframes are loaded.
export const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
export const db = getFirestore(app);

export { onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, updatePassword,
  doc, setDoc, updateDoc, deleteDoc, runTransaction, writeBatch };

// Everything lives under tutors/{your user id}/... so the security rules can lock it to you.
export const col = name => collection(db, "tutors", auth.currentUser.uid, name);
export const ref = (name, id) => doc(db, "tutors", auth.currentUser.uid, name, id);

export async function list(name) {
  const snap = await getDocs(col(name));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
export async function get(name, id) {
  const s = await getDoc(ref(name, id));
  return s.exists() ? { id: s.id, ...s.data() } : null;
}
// Audit log: records important changes (spec section 12.4)
export async function audit(action, detail = "") {
  try { await setDoc(doc(col("audit")), { at: new Date().toISOString(), action, detail: String(detail) }); } catch (e) { console.warn(e); }
}
