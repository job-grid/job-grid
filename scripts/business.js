import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./supabase-config.js";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
});
const login = document.querySelector("#business-login");
const workspace = document.querySelector("#business-workspace");
const form = document.querySelector("#business-login-form");
const status = document.querySelector("#business-status");
const identity = document.querySelector("#business-identity");
const signOut = document.querySelector("#business-sign-out");
let currentSession = null;

function showSignedOut(message = "") {
  currentSession = null;
  workspace.hidden = true;
  login.hidden = false;
  signOut.hidden = true;
  status.textContent = message;
}
async function verifyStaff(session) {
  if (!session?.access_token) throw new Error("Sign in with an authorized Job-Grid staff account.");
  const response = await fetch(SUPABASE_URL + "/functions/v1/staff-applications?verify=1", {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: "Bearer " + session.access_token },
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Your staff access could not be verified.");
  const roles = Array.isArray(result.roles) ? result.roles : [];
  if (!roles.some(role => ["reviewer", "publisher", "system_admin", "auditor"].includes(role))) {
    throw new Error("This account does not have Job-Grid business workspace permission.");
  }
  currentSession = session;
  login.hidden = true;
  workspace.hidden = false;
  signOut.hidden = false;
  identity.textContent = "Signed in as " + (session.user?.email || "authorized staff") + ".";
  status.textContent = "";
}
form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  status.textContent = "Checking your staff account…";
  const email = document.querySelector("#business-email").value.trim().toLowerCase();
  const password = document.querySelector("#business-password").value;
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.session) throw new Error("Sign-in failed. Check your details and email verification.");
    await verifyStaff(data.session);
  } catch (error) {
    await supabase.auth.signOut();
    showSignedOut(error instanceof Error ? error.message : "Sign-in failed.");
  } finally {
    button.disabled = false;
  }
});
signOut.addEventListener("click", async () => {
  signOut.disabled = true;
  try {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    showSignedOut("You have signed out.");
    form.reset();
  } catch {
    status.textContent = "Sign-out could not be confirmed. Check your connection and try again.";
  } finally {
    signOut.disabled = false;
  }
});
supabase.auth.onAuthStateChange((_event, session) => {
  if (!session) showSignedOut();
});
const { data } = await supabase.auth.getSession();
if (data.session) {
  try { await verifyStaff(data.session); }
  catch (error) { await supabase.auth.signOut(); showSignedOut(error instanceof Error ? error.message : "Staff access could not be verified."); }
}
