import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";

const origin = Deno.env.get("SITE_ORIGIN") ?? "https://job-grid.co.ke";
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Vary": "Origin",
};
const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const clean = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null;
const optional = (value: unknown, max: number): string | null | undefined =>
  value === undefined || value === null || value === "" ? null :
    typeof value === "string" && value.trim().length <= max ? value.trim() : undefined;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "GET" && req.method !== "POST") return json(405, { error: "Method not allowed." });
  const requestOrigin = req.headers.get("origin");
  if (requestOrigin && requestOrigin !== origin) return json(403, { error: "Origin not allowed." });

  const token = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return json(401, { error: "Sign in to access Business Manager." });
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json(503, { error: "Business Manager service is not configured." });

  // The service key is server-only. The actor identity always comes from the verified token.
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth, error: authError } = await db.auth.getUser(token);
  if (authError || !auth.user) return json(401, { error: "Session invalid. Sign in again." });
  const userId = auth.user.id;

  const { data: staffRows, error: staffError } = await db.from("staff_roles")
    .select("role").eq("user_id", userId);
  if (staffError) return json(503, { error: "Could not verify staff permissions." });
  const staffRoles = (staffRows ?? []).map((row) => row.role);
  const isStaffReader = staffRoles.some((role) => ["system_admin", "reviewer", "auditor"].includes(role));
  const isSystemAdmin = staffRoles.includes("system_admin");

  if (req.method === "POST") {
    const declaredLength = Number(req.headers.get("content-length") ?? "0");
    if (declaredLength > 16384) return json(413, { error: "Request is too large." });
    let body: Record<string, unknown>;
    try {
      const raw = await req.text();
      if (new TextEncoder().encode(raw).length > 16384) return json(413, { error: "Request is too large." });
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid body");
      body = parsed as Record<string, unknown>;
    } catch {
      return json(400, { error: "Send a valid JSON request." });
    }

    const action = body.action;
    if (action === "register_organisation") {
      const legalName = clean(body.legal_name, 200);
      const displayName = clean(body.display_name, 160);
      const countryCode = clean(body.country_code, 2);
      const website = optional(body.website, 2048);
      const region = optional(body.region, 120);
      const city = optional(body.city, 120);
      const industry = optional(body.industry, 120);
      const companySize = optional(body.company_size, 20);
      if (!legalName || legalName.length < 2 || !displayName || displayName.length < 2 ||
          !countryCode || !/^[A-Za-z]{2}$/.test(countryCode) ||
          website === undefined || (website !== null && !/^https:\/\//i.test(website)) ||
          region === undefined || city === undefined || industry === undefined ||
          companySize === undefined ||
          (companySize !== null && !["1_10","11_50","51_200","201_500","501_1000","1000_plus"].includes(companySize))) {
        return json(422, { error: "Check the organisation name, country, website and company details." });
      }
      const { data, error } = await db.rpc("employer_register_organization", {
        p_actor_id: userId, p_legal_name: legalName, p_display_name: displayName,
        p_country_code: countryCode.toUpperCase(), p_website: website,
        p_region: region, p_city: city, p_industry: industry, p_company_size: companySize,
      });
      if (error) return json(error.code === "23505" ? 409 : 422, { error: "Organisation registration could not be completed. Check the details and try again." });
      return json(201, { organisation: data });
    }

    if (action === "save_contact") {
      const employerId = body.employer_id;
      const contactId = body.contact_id ?? null;
      const contactName = clean(body.contact_name, 160);
      const email = optional(body.email, 254);
      const phone = optional(body.phone, 40);
      const jobTitle = optional(body.job_title, 120);
      const isPrimary = body.is_primary === true;
      if (!uuid(employerId) || (contactId !== null && !uuid(contactId)) ||
          !contactName || contactName.length < 2 || email === undefined || phone === undefined ||
          jobTitle === undefined || (email !== null && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length < 5)) ||
          (phone !== null && phone.length < 7) ||
          (body.is_primary !== undefined && typeof body.is_primary !== "boolean")) {
        return json(422, { error: "Check the employer and contact details." });
      }
      // Reviewers/auditors are read-only. Contact writes require an active employer
      // owner/admin/recruiter membership; staff roles never grant tenant write access.
      const { data: membership, error: membershipError } = await db.from("employer_memberships")
        .select("member_role").eq("employer_id", employerId).eq("user_id", userId)
        .eq("membership_status", "active").maybeSingle();
      if (membershipError) return json(503, { error: "Could not verify employer permissions." });
      if (!membership || !["owner", "admin", "recruiter"].includes(membership.member_role)) {
        return json(403, { error: "You do not have permission to manage contacts for this organisation." });
      }
      const { data, error } = await db.rpc("employer_contact_save", {
        p_actor_id: userId, p_employer_id: employerId, p_contact_id: contactId,
        p_contact_name: contactName, p_email: email, p_phone: phone,
        p_job_title: jobTitle, p_is_primary: isPrimary,
      });
      if (error) return json(error.code === "P0002" ? 404 : 422, { error: "Contact could not be saved. Check the details and try again." });
      return json(200, { contact: data });
    }
    if (action === "invite_member") {
      const employerId = body.employer_id;
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const memberRole = body.member_role;
      if (!uuid(employerId) || email.length > 254 ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
          !["owner", "admin", "recruiter", "viewer"].includes(String(memberRole))) {
        return json(422, { error: "Check the organisation, email address and team role." });
      }
      const { data: invitationId, error: startError } = await db.rpc("employer_invitation_start", {
        p_actor_id: userId, p_employer_id: employerId, p_email: email, p_role: memberRole,
      });
      if (startError) {
        const status = startError.code === "42501" ? 403 : startError.code === "23505" ? 409 : 422;
        return json(status, { error: "The invitation could not be started. Check your organisation permissions and existing membership." });
      }
      const siteOrigin = Deno.env.get("SITE_ORIGIN") ?? "https://job-grid.co.ke";
      if (siteOrigin !== "https://job-grid.co.ke" && siteOrigin !== "https://www.job-grid.co.ke") {
        await db.rpc("employer_invitation_fail", { p_invitation_id: invitationId });
        return json(503, { error: "Invitation delivery is not configured for this site." });
      }
      const { data: invited, error: inviteError } = await db.auth.admin.inviteUserByEmail(email, {
        redirectTo: siteOrigin + "/business/invite.html?invitation=" + encodeURIComponent(invitationId),
        data: { employer_invitation_id: invitationId },
      });
      if (inviteError || !invited.user?.id) {
        await db.rpc("employer_invitation_fail", { p_invitation_id: invitationId });
        return json(422, { error: "The invitation email could not be sent. Confirm the address and try again." });
      }
      const { error: finalizeError } = await db.rpc("employer_invitation_finalize", {
        p_invitation_id: invitationId, p_invited_user_id: invited.user.id,
      });
      if (finalizeError) {
        // Do not grant membership on a partial failure. The invitation remains non-authorizing
        // and requires an administrator to reconcile before another email is sent.
        return json(503, { error: "The email was sent, but membership setup needs administrator reconciliation. No access has been granted." });
      }
      return json(202, { invitation: { id: invitationId, email, member_role: memberRole, status: "sent" } });
    }
    if (action === "accept_invitation") {
      const invitationId = body.invitation_id;
      if (!uuid(invitationId)) return json(422, { error: "The invitation link is not valid." });
      const { data, error } = await db.rpc("employer_invitation_accept", {
        p_actor_id: userId, p_invitation_id: invitationId,
      });
      if (error) {
        const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 422;
        return json(status, { error: "This invitation is invalid, expired, or does not match your verified email." });
      }
      return json(200, { membership: data });
    }
    if (action === "manage_membership") {
      const employerId = body.employer_id;
      const membershipId = body.membership_id;
      const operation = body.operation;
      const memberRole = body.member_role ?? null;
      const membershipStatus = body.membership_status ?? null;
      if (!uuid(employerId) || !uuid(membershipId) ||
          !["set_role", "set_status"].includes(String(operation)) ||
          (operation === "set_role" && !["owner", "admin", "recruiter", "viewer"].includes(String(memberRole))) ||
          (operation === "set_status" && !["active", "suspended", "revoked"].includes(String(membershipStatus)))) {
        return json(422, { error: "Check the organisation, membership and requested change." });
      }
      // The database RPC rechecks actor and target roles under row locks and audits atomically.
      const { data, error } = await db.rpc("employer_membership_manage", {
        p_actor_id: userId, p_employer_id: employerId, p_membership_id: membershipId,
        p_operation: operation, p_member_role: memberRole, p_membership_status: membershipStatus,
      });
      if (error) {
        const status = error.code === "P0002" ? 404 : error.code === "42501" ? 403 :
          error.code === "23514" ? 409 : 422;
        return json(status, { error: "Membership could not be changed. Check your organisation permissions and try again." });
      }
      return json(200, { membership: data });
    }
    return json(400, { error: "Choose a supported Business Manager action." });
  }

  const params = new URL(req.url).searchParams;
  const rawLimit = Number(params.get("limit") ?? "25");
  const rawOffset = Number(params.get("offset") ?? "0");
  const employerId = params.get("employer_id");
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100 ||
      !Number.isInteger(rawOffset) || rawOffset < 0 || rawOffset > 1000000) {
    return json(422, { error: "Use a limit from 1 to 100 and a non-negative offset." });
  }
  if (employerId && !uuid(employerId)) return json(422, { error: "Choose a valid employer organisation." });

  let allowedIds: string[] | null = null;
  if (!isStaffReader || params.get("view") === "employer" || params.get("view") === "team") {
    const { data: memberships, error: membershipError } = await db.from("employer_memberships")
      .select("employer_id").eq("user_id", userId).eq("membership_status", "active");
    if (membershipError) return json(503, { error: "Could not verify employer membership." });
    allowedIds = [...new Set((memberships ?? []).map((row) => row.employer_id))];
    if (!allowedIds.length && params.get("view") !== "employer") return json(403, { error: "No active employer organisation access was found." });
  }

  const teamView = params.get("view") === "team";
  if (teamView) {
    if (!employerId || !allowedIds || !allowedIds.includes(employerId)) {
      return json(404, { error: "Employer organisation not found." });
    }
    const { data: actorMembership, error: actorMembershipError } = await db.from("employer_memberships")
      .select("member_role").eq("employer_id", employerId).eq("user_id", userId)
      .eq("membership_status", "active").maybeSingle();
    if (actorMembershipError) return json(503, { error: "Could not verify team permissions." });
    if (!actorMembership || !["owner", "admin"].includes(actorMembership.member_role)) {
      return json(403, { error: "Only an active organisation owner or admin can view team administration." });
    }
    const [membersResult, invitationsResult] = await Promise.all([
      db.from("employer_memberships")
        .select("id,user_id,member_role,membership_status,invited_by,created_at,updated_at")
        .eq("employer_id", employerId).order("created_at", { ascending: true }).range(rawOffset, rawOffset + rawLimit - 1),
      db.from("employer_invitations")
        .select("id,email,invited_role,invitation_status,expires_at,created_at")
        .eq("employer_id", employerId).in("invitation_status", ["pending", "sent", "failed"])
        .order("created_at", { ascending: false }).limit(100),
    ]);
    if (membersResult.error || invitationsResult.error) {
      return json(503, { error: "Could not load the organisation team." });
    }
    const members = await Promise.all((membersResult.data ?? []).map(async (member) => {
      const { data: account } = await db.auth.admin.getUserById(member.user_id);
      return {
        id: member.id, user_id: member.user_id, email: account.user?.email ?? null,
        member_role: member.member_role, membership_status: member.membership_status,
        created_at: member.created_at, updated_at: member.updated_at,
      };
    }));
    return json(200, {
      members,
      invitations: invitationsResult.data ?? [],
      permissions: { actor_role: actorMembership.member_role, can_invite_admin: actorMembership.member_role === "owner" },
      pagination: { limit: rawLimit, offset: rawOffset, has_more: (membersResult.data ?? []).length === rawLimit },
    });
  }

  if (employerId) {
    if (allowedIds && !allowedIds.includes(employerId)) return json(404, { error: "Employer organisation not found." });
    const { data: organisation, error } = await db.from("employer_organizations")
      .select("id,legal_name,display_name,website,country_code,region,city,industry,company_size,verification_status,created_at,updated_at")
      .eq("id", employerId).maybeSingle();
    if (error) return json(503, { error: "Could not load employer organisation." });
    if (!organisation) return json(404, { error: "Employer organisation not found." });

    const [contactsResult, linksResult] = await Promise.all([
      db.from("employer_contacts").select("id,contact_name,email,phone,job_title,is_primary,created_at")
        .eq("employer_id", employerId).order("is_primary", { ascending: false }).order("created_at", { ascending: false }),
      db.from("employer_job_links").select("id,job_id,relationship_status,created_at", { count: "exact" })
        .eq("employer_id", employerId).order("created_at", { ascending: false })
        .range(rawOffset, rawOffset + rawLimit - 1),
    ]);
    if (contactsResult.error || linksResult.error) return json(503, { error: "Could not load private employer details." });
    const jobLinks = linksResult.data ?? [];
    const jobLinksTotal = linksResult.count ?? rawOffset + jobLinks.length;
    if ((contactsResult.data ?? []).length) {
      const { error: auditError } = await db.from("audit_logs").insert({
        actor_id: userId, action: "employer_crm_contacts_viewed",
        entity_type: "employer_organization", entity_id: employerId,
        details: { contact_count: contactsResult.data.length },
      });
      if (auditError) return json(503, { error: "Private contact access could not be audited. Try again." });
    }
    return json(200, {
      organisation, contacts: contactsResult.data ?? [], job_links: jobLinks,
      job_links_pagination: { limit: rawLimit, offset: rawOffset, total: jobLinksTotal, has_more: rawOffset + jobLinks.length < jobLinksTotal },
      permissions: { staff: isStaffReader, can_manage: isSystemAdmin },
    });
  }

  let query = db.from("employer_organizations")
    .select("id,legal_name,display_name,country_code,region,city,industry,company_size,verification_status,created_at,updated_at", { count: "exact" })
    .order("created_at", { ascending: false }).range(rawOffset, rawOffset + rawLimit - 1);
  if (allowedIds) query = query.in("id", allowedIds);
  const { data, error, count } = await query;
  if (error) return json(503, { error: "Could not load employer organisations." });
  const organisations = data ?? [];
  const total = count ?? rawOffset + organisations.length;
  return json(200, {
    organisations,
    pagination: { limit: rawLimit, offset: rawOffset, total, has_more: rawOffset + organisations.length < total },
    permissions: { staff: isStaffReader, can_manage: isSystemAdmin },
  });
});
