import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./supabase-config.js";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
});
const login = document.querySelector("#employer-login");
const workspace = document.querySelector("#employer-workspace");
const signOut = document.querySelector("#employer-sign-out");
const status = document.querySelector("#employer-status");
const teamStatus = document.querySelector("#employer-team-status");
const organisationSelect = document.querySelector("#employer-organisation");
const membersNode = document.querySelector("#employer-members");
const invitationsNode = document.querySelector("#employer-invitations");
const inviteForm = document.querySelector("#employer-invite-form");
let session = null;
let permissions = { actor_role: "viewer", can_invite_admin: false };

function message(node, value) { node.textContent = value; }
async function api(path, options = {}) {
  const response = await fetch(SUPABASE_URL + "/functions/v1/business-manager" + path, {
    ...options, cache: "no-store",
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: "Bearer " + session.access_token,
      ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data;
}
function escapeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function renderTable(target, rows, columns, empty) {
  if (!rows.length) { target.textContent = empty; return; }
  const table = document.createElement("table");
  table.className = "employer-team-table";
  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  for (const column of columns) { const th = document.createElement("th"); th.textContent = column.label; headerRow.append(th); }
  head.append(headerRow); table.append(head);
  const body = document.createElement("tbody");
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const column of columns) {
      const td = document.createElement("td");
      if (column.render) td.append(column.render(row));
      else td.textContent = row[column.key] ?? "—";
      tr.append(td);
    }
    body.append(tr);
  }
  table.append(body); target.replaceChildren(table);
}
async function loadTeam() {
  const employerId = organisationSelect.value;
  if (!employerId) return;
  message(teamStatus, "Loading team…");
  const data = await api("?view=team&employer_id=" + encodeURIComponent(employerId));
  permissions = data.permissions;
  const role = document.querySelector("#employer-invite-role");
  for (const option of role.options) option.disabled = ["owner", "admin"].includes(option.value) && !permissions.can_invite_admin;
  renderTable(membersNode, data.members, [
    { label: "Email", key: "email" }, { label: "Role", key: "member_role" },
    { label: "Status", key: "membership_status" },
    { label: "Change role", render: member => {
      const select = document.createElement("select");
      for (const value of ["owner", "admin", "recruiter", "viewer"]) {
        const option = document.createElement("option"); option.value = value; option.textContent = value;
        option.selected = value === member.member_role; option.disabled = ["owner", "admin"].includes(value) && !permissions.can_invite_admin;
        select.append(option);
      }
      select.disabled = member.user_id === session.user.id;
      select.addEventListener("change", async () => {
        try { await api("", { method: "POST", body: JSON.stringify({ action: "manage_membership", employer_id: employerId, membership_id: member.id, operation: "set_role", member_role: select.value }) }); await loadTeam(); }
        catch (error) { message(teamStatus, error.message); await loadTeam(); }
      });
      return select;
    }},
    { label: "Access", render: member => {
      const button = document.createElement("button"); button.type = "button";
      button.textContent = member.membership_status === "active" ? "Suspend" : "Activate";
      button.disabled = member.user_id === session.user.id;
      button.addEventListener("click", async () => {
        const next = member.membership_status === "active" ? "suspended" : "active";
        try { await api("", { method: "POST", body: JSON.stringify({ action: "manage_membership", employer_id: employerId, membership_id: member.id, operation: "set_status", membership_status: next }) }); await loadTeam(); }
        catch (error) { message(teamStatus, error.message); }
      });
      return button;
    }},
  ], "No team members found.");
  renderTable(invitationsNode, data.invitations, [
    { label: "Email", key: "email" }, { label: "Role", key: "invited_role" },
    { label: "Status", key: "invitation_status" }, { label: "Expires", render: row => document.createTextNode(new Date(row.expires_at).toLocaleDateString()) },
  ], "No pending invitations.");
  message(teamStatus, "");
}
async function verifySession(nextSession) {
  session = nextSession;
  const data = await api("?view=employer");
  const organisations = data.organisations || [];
  if (!organisations.length) throw new Error("No active employer organisation was found for this account.");
  organisationSelect.replaceChildren(...organisations.map(org => {
    const option = document.createElement("option"); option.value = org.id; option.textContent = org.display_name; return option;
  }));
  login.hidden = true; workspace.hidden = false; signOut.hidden = false;
  await loadTeam();
}
document.querySelector("#employer-login-form").addEventListener("submit", async event => {
  event.preventDefault(); const button = event.currentTarget.querySelector("button"); button.disabled = true;
  message(status, "Checking your account…");
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: document.querySelector("#employer-email").value.trim().toLowerCase(),
      password: document.querySelector("#employer-password").value,
    });
    if (error || !data.session) throw new Error("Sign-in failed. Check your details and email verification.");
    await verifySession(data.session);
  } catch (error) { await supabase.auth.signOut(); session = null; message(status, error.message); }
  finally { button.disabled = false; }
});
organisationSelect.addEventListener("change", () => loadTeam().catch(error => message(teamStatus, error.message)));
inviteForm.addEventListener("submit", async event => {
  event.preventDefault(); const button = inviteForm.querySelector("button"); button.disabled = true;
  try {
    await api("", { method: "POST", body: JSON.stringify({
      action: "invite_member", employer_id: organisationSelect.value,
      email: document.querySelector("#employer-invite-email").value.trim().toLowerCase(),
      member_role: document.querySelector("#employer-invite-role").value,
    }) });
    inviteForm.reset(); message(teamStatus, "Invitation sent. The member must verify their email and accept it.");
    await loadTeam();
  } catch (error) { message(teamStatus, error.message); }
  finally { button.disabled = false; }
});
signOut.addEventListener("click", async () => {
  const { error } = await supabase.auth.signOut();
  if (error) { message(status, "Sign-out could not be confirmed."); return; }
  session = null; workspace.hidden = true; login.hidden = false; signOut.hidden = true;
});
supabase.auth.onAuthStateChange((_event, nextSession) => { if (!nextSession) { session = null; workspace.hidden = true; login.hidden = false; signOut.hidden = true; } });
const { data } = await supabase.auth.getSession();
if (data.session) {
  try { await verifySession(data.session); }
  catch (error) { await supabase.auth.signOut(); message(status, error.message); }
}
