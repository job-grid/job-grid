import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./supabase-config.js";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
});
const login = document.querySelector("#employer-login");
const workspace = document.querySelector("#employer-workspace");
const registration = document.querySelector("#employer-register");
const signOut = document.querySelector("#employer-sign-out");
const status = document.querySelector("#employer-status");
const registerStatus = document.querySelector("#employer-register-status");
const teamStatus = document.querySelector("#employer-team-status");
const organisationSelect = document.querySelector("#employer-organisation");
const organisationDetails = document.querySelector("#employer-organisation-details");
const contactsNode = document.querySelector("#employer-contacts");
const jobLinksNode = document.querySelector("#employer-job-links");
const jobLinksPagination = document.querySelector("#employer-job-links-pagination");
let jobLinksOffset = 0;
const jobLinksPageSize = 25;
const membersNode = document.querySelector("#employer-members");
const invitationsNode = document.querySelector("#employer-invitations");
const inviteForm = document.querySelector("#employer-invite-form");
const contactForm = document.querySelector("#employer-contact-form");
let session = null;
let permissions = { actor_role: "viewer", can_invite_admin: false };
let canEditContacts = false;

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
function resetContactForm() { contactForm.reset(); document.querySelector("#employer-contact-id").value = ""; }
async function loadOrganisation(offset = 0) {
  const employerId = organisationSelect.value;
  if (!employerId) return;
  const data = await api("?employer_id=" + encodeURIComponent(employerId) + "&limit=" + jobLinksPageSize + "&offset=" + offset);
  const org = data.organisation;
  canEditContacts = ["owner", "admin", "recruiter"].includes(permissions.actor_role);
  organisationDetails.replaceChildren();
  for (const [label, value] of [
    ["Legal name", org.legal_name], ["Country", org.country_code], ["Location", [org.city, org.region].filter(Boolean).join(", ")],
    ["Industry", org.industry], ["Company size", org.company_size], ["Verification", org.verification_status],
    ["Website", org.website],
  ]) {
    const item = document.createElement("div"); item.className = "employer-detail";
    const strong = document.createElement("strong"); strong.textContent = label;
    const span = document.createElement("span"); span.textContent = value || "Not provided";
    item.append(strong, span); organisationDetails.append(item);
  }
  contactForm.hidden = !canEditContacts;
  renderTable(contactsNode, data.contacts, [
    { label: "Name", key: "contact_name" }, { label: "Email", key: "email" },
    { label: "Phone", key: "phone" }, { label: "Title", key: "job_title" },
    { label: "Primary", render: row => document.createTextNode(row.is_primary ? "Yes" : "No") },
    { label: "Edit", render: row => {
      const button = document.createElement("button"); button.type = "button"; button.textContent = "Edit";
      button.disabled = !canEditContacts;
      button.addEventListener("click", () => {
        document.querySelector("#employer-contact-id").value = row.id;
        document.querySelector("#employer-contact-name").value = row.contact_name || "";
        document.querySelector("#employer-contact-email").value = row.email || "";
        document.querySelector("#employer-contact-phone").value = row.phone || "";
        document.querySelector("#employer-contact-title").value = row.job_title || "";
        document.querySelector("#employer-contact-primary").checked = row.is_primary === true;
        contactForm.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      return button;
    }},
  ], "No contacts have been added.");
  const jobLinks = data.job_links || [];
  const page = data.job_links_pagination || { limit: jobLinksPageSize, offset, total: jobLinks.length, has_more: false };
  jobLinksOffset = page.offset;
  renderTable(jobLinksNode, jobLinks, [
    { label: "Job ID", key: "job_id" },
    { label: "Relationship", key: "relationship_status" },
    { label: "Linked", render: row => document.createTextNode(row.created_at ? new Date(row.created_at).toLocaleDateString() : "—") },
  ], "No jobs are linked to this organisation yet.");
  jobLinksPagination.replaceChildren();
  if (page.total > page.limit) {
    const previous = document.createElement("button");
    previous.type = "button"; previous.className = "button button-secondary";
    previous.textContent = "Previous"; previous.disabled = page.offset <= 0;
    previous.addEventListener("click", () => loadOrganisation(Math.max(0, page.offset - page.limit)).catch(error => message(teamStatus, error.message)));
    const next = document.createElement("button");
    next.type = "button"; next.className = "button button-secondary";
    next.textContent = "Next"; next.disabled = !page.has_more;
    next.addEventListener("click", () => loadOrganisation(page.offset + page.limit).catch(error => message(teamStatus, error.message)));
    const summary = document.createElement("span");
    const first = page.total ? page.offset + 1 : 0;
    summary.textContent = first + "–" + (page.offset + jobLinks.length) + " of " + page.total + " linked jobs";
    jobLinksPagination.append(previous, summary, next);
  } else {
    jobLinksPagination.textContent = page.total ? page.total + " linked job(s)" : "";
  }
}
async function loadTeam() {
  const employerId = organisationSelect.value;
  if (!employerId) return;
  message(teamStatus, "Loading organisation…");
  permissions = { actor_role: "viewer", can_invite_admin: false };
  try {
    const data = await api("?view=team&employer_id=" + encodeURIComponent(employerId));
    permissions = data.permissions;
    canEditContacts = ["owner", "admin", "recruiter"].includes(permissions.actor_role);
    contactForm.hidden = !canEditContacts;
    await loadOrganisation();
    const role = document.querySelector("#employer-invite-role");
    for (const option of role.options) option.disabled = ["owner", "admin"].includes(option.value) && !permissions.can_invite_admin;
    renderTable(membersNode, data.members, [
      { label: "Email", key: "email" }, { label: "Role", key: "member_role" }, { label: "Status", key: "membership_status" },
      { label: "Change role", render: member => {
        const select = document.createElement("select");
        for (const value of ["owner", "admin", "recruiter", "viewer"]) {
          const option = document.createElement("option"); option.value = value; option.textContent = value;
          option.selected = value === member.member_role; option.disabled = ["owner", "admin"].includes(value) && !permissions.can_invite_admin;
          select.append(option);
        }
        select.disabled = member.user_id === session.user.id || !["owner", "admin"].includes(permissions.actor_role);
        select.addEventListener("change", async () => {
          try { await api("", { method: "POST", body: JSON.stringify({ action: "manage_membership", employer_id: employerId, membership_id: member.id, operation: "set_role", member_role: select.value }) }); await loadTeam(); }
          catch (error) { message(teamStatus, error.message); await loadTeam(); }
        });
        return select;
      }},
      { label: "Access", render: member => {
        const button = document.createElement("button"); button.type = "button";
        button.textContent = member.membership_status === "active" ? "Suspend" : "Activate";
        button.disabled = member.user_id === session.user.id || !["owner", "admin"].includes(permissions.actor_role);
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
  } catch (error) {
    membersNode.textContent = "Team management is available to organisation owners and admins.";
    invitationsNode.textContent = "";
    permissions = { actor_role: "viewer", can_invite_admin: false };
    canEditContacts = false;
    contactForm.hidden = true;
    await loadOrganisation();
  }
  message(teamStatus, "");
}
async function verifySession(nextSession) {
  session = nextSession;
  const data = await api("?view=employer");
  const organisations = data.organisations || [];
  login.hidden = true; signOut.hidden = false;
  if (!organisations.length) {
    workspace.hidden = true; registration.hidden = false;
    return;
  }
  registration.hidden = true; workspace.hidden = false;
  organisationSelect.replaceChildren(...organisations.map(org => {
    const option = document.createElement("option"); option.value = org.id; option.textContent = org.display_name; return option;
  }));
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
document.querySelector("#employer-register-form").addEventListener("submit", async event => {
  event.preventDefault(); const button = event.currentTarget.querySelector("button"); button.disabled = true;
  message(registerStatus, "Registering your organisation…");
  try {
    await api("", { method: "POST", body: JSON.stringify({
      action: "register_organisation",
      legal_name: document.querySelector("#org-legal-name").value.trim(),
      display_name: document.querySelector("#org-display-name").value.trim(),
      country_code: document.querySelector("#org-country").value.trim().toUpperCase(),
      website: document.querySelector("#org-website").value.trim() || null,
      region: document.querySelector("#org-region").value.trim() || null,
      city: document.querySelector("#org-city").value.trim() || null,
      industry: document.querySelector("#org-industry").value.trim() || null,
      company_size: document.querySelector("#org-size").value || null,
    }) });
    registration.hidden = true; await verifySession(session);
  } catch (error) { message(registerStatus, error.message); }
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
contactForm.addEventListener("submit", async event => {
  event.preventDefault(); const button = contactForm.querySelector('button[type="submit"]'); button.disabled = true;
  try {
    await api("", { method: "POST", body: JSON.stringify({
      action: "save_contact", employer_id: organisationSelect.value,
      contact_id: document.querySelector("#employer-contact-id").value || null,
      contact_name: document.querySelector("#employer-contact-name").value.trim(),
      email: document.querySelector("#employer-contact-email").value.trim() || null,
      phone: document.querySelector("#employer-contact-phone").value.trim() || null,
      job_title: document.querySelector("#employer-contact-title").value.trim() || null,
      is_primary: document.querySelector("#employer-contact-primary").checked,
    }) });
    resetContactForm(); message(teamStatus, "Contact saved."); await loadOrganisation();
  } catch (error) { message(teamStatus, error.message); }
  finally { button.disabled = false; }
});
document.querySelector("#employer-contact-cancel").addEventListener("click", resetContactForm);
signOut.addEventListener("click", async () => {
  const { error } = await supabase.auth.signOut();
  if (error) { message(status, "Sign-out could not be confirmed."); return; }
  session = null; workspace.hidden = true; registration.hidden = true; login.hidden = false; signOut.hidden = true;
});
supabase.auth.onAuthStateChange((_event, nextSession) => { if (!nextSession) { session = null; workspace.hidden = true; registration.hidden = true; login.hidden = false; signOut.hidden = true; } });
const { data } = await supabase.auth.getSession();
if (data.session) {
  try { await verifySession(data.session); }
  catch (error) { await supabase.auth.signOut(); session = null; message(status, error.message); }
}
