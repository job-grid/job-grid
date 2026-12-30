import { createManagerAuthFromEnv } from "./manager-auth-env.js";
import { ROLE_CAPABILITIES } from "./auth.js";
import { parseApplicationPageRequest, createApplicationPageCursor } from "./pagination.js";
import { parsePublicApplicationMultipart } from "./public-application.js";
import { submitPublicApplication } from "./public-application-service.js";

const NO_STORE = { "Cache-Control": "no-store" };
const CORS_HEADERS = {
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "600",
  "Vary": "Origin",
};

function allowedOrigins(env) {
  if (typeof env?.MANAGER_ALLOWED_ORIGINS !== "string") return new Set();
  const origins = new Set();
  for (const entry of env.MANAGER_ALLOWED_ORIGINS.split(",")) {
    const value = entry.trim();
    if (!value) continue;
    let parsed;
    try { parsed = new URL(value); } catch { throw new Error("invalid_manager_allowed_origin"); }
    if (parsed.protocol !== "https:" || parsed.origin !== value || parsed.username ||
        parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
      throw new Error("invalid_manager_allowed_origin");
    }
    origins.add(parsed.origin);
  }
  return origins;
}

function corsForRequest(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return { headers: {}, denied: false, preflight: false };
  let allowlist;
  try { allowlist = allowedOrigins(env); } catch {
    return { headers: {}, denied: true, preflight: request.method === "OPTIONS" };
  }
  if (!allowlist.has(origin)) {
    return { headers: {}, denied: true, preflight: request.method === "OPTIONS" };
  }
  return {
    headers: { ...CORS_HEADERS, "Access-Control-Allow-Origin": origin },
    denied: false,
    preflight: request.method === "OPTIONS",
  };
}

export function createWorker({ createAuth = createManagerAuthFromEnv, fetchImpl = fetch } = {}) {
  // Reuse auth dependencies for the lifetime of this Worker isolate and env
  // binding object. A new env object (including after a binding rotation) gets
  // a fresh resolver and role-store configuration.
  const authByEnv = new WeakMap();
  // Best-effort per-isolate guard only. It is not a distributed rate limiter;
  // production must add Cloudflare edge rate limiting before public cutover.
  const requestWindows = new Map();
  const RATE_LIMIT_WINDOW_MS = 60_000;
  const RATE_LIMIT_MAX_REQUESTS = 120;
  const RATE_LIMIT_MAX_KEYS = 10_000;

  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const isApi = url.pathname.startsWith("/api/");
      const cors = isApi ? corsForRequest(request, env) : {
        headers: {}, denied: false, preflight: false
      };

      if (isApi && cors.denied) {
        return Response.json({ error: "origin_not_allowed" }, {
          status: 403, headers: { ...NO_STORE, Vary: "Origin" }
        });
      }

      if (isApi && cors.preflight) {
        const preflightMethod = request.headers.get("access-control-request-method");
        const getRoute = url.pathname === "/api/staff/session" || url.pathname === "/api/applications" ||
          /^\/api\/applications\/[0-9a-f-]{36}$/i.test(url.pathname);
        const notesRoute = /^\/api\/applications\/[0-9a-f-]{36}\/notes$/i.test(url.pathname);
        const statusRoute = /^\/api\/applications\/[0-9a-f-]{36}\/status$/i.test(url.pathname);
        const cvRoute = /^\/api\/applications\/[0-9a-f-]{36}\/cv-link$/i.test(url.pathname);
        const publicApplicationRoute = url.pathname === "/api/public/applications";
        if (!(getRoute && preflightMethod === "GET") && !((notesRoute || statusRoute || cvRoute || publicApplicationRoute) && preflightMethod === "POST")) {
          return new Response(null, { status: 403, headers: { ...NO_STORE, Vary: "Origin" } });
        }
        const requestedHeaders = (request.headers.get("access-control-request-headers") || "")
          .split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
        if (requestedHeaders.some(value => !["authorization", "content-type"].includes(value))) {
          return new Response(null, { status: 403, headers: { ...NO_STORE, Vary: "Origin" } });
        }
        return new Response(null, {
          status: 204,
          headers: {
            ...NO_STORE,
            ...cors.headers,
            "Access-Control-Allow-Methods": getRoute ? "GET" : "POST",
          },
        });
      }

      if (url.pathname === "/api/health") {
        if (request.method !== "GET") {
          return Response.json({ error: "method_not_allowed" }, {
            status: 405, headers: { ...NO_STORE, ...cors.headers, Allow: "GET" }
          });
        }
        return Response.json(
          { status: "ok", service: "job-grid-manager-api", mode: "bootstrap" },
          { headers: { ...NO_STORE, ...cors.headers } },
        );
      }



      // Lightweight abuse guard for API calls. Cloudflare supplies CF-Connecting-IP
      // at the edge; this in-memory window is intentionally only a best-effort
      // per-isolate backstop, never the sole production rate-limit control.
      if (isApi) {
        const now = Date.now();
        const clientKey = request.headers.get("cf-connecting-ip") || "unknown-client";
        let window = requestWindows.get(clientKey);
        if (!window || now - window.startedAt >= RATE_LIMIT_WINDOW_MS) {
          if (requestWindows.size >= RATE_LIMIT_MAX_KEYS && !requestWindows.has(clientKey)) {
            const oldestKey = requestWindows.keys().next().value;
            if (oldestKey !== undefined) requestWindows.delete(oldestKey);
          }
          window = { startedAt: now, count: 0 };
          requestWindows.set(clientKey, window);
        }
        window.count += 1;
        if (window.count > RATE_LIMIT_MAX_REQUESTS) {
          const retryAfter = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - window.startedAt)) / 1000));
          return Response.json({ error: "rate_limit_exceeded" }, {
            status: 429,
            headers: { ...NO_STORE, ...cors.headers, "Retry-After": String(retryAfter) }
          });
        }
      }

      // Public candidate application submission. Multipart is capped and validated
      // before any database or private-storage operation.
      if (url.pathname === "/api/public/applications") {
        if (request.method !== "POST") {
          return Response.json({ error: "method_not_allowed" }, {
            status: 405, headers: { ...NO_STORE, ...cors.headers, Allow: "POST" }
          });
        }
        const parsed = await parsePublicApplicationMultipart(request);
        if (!parsed.ok) {
          return Response.json({ error: parsed.error }, {
            status: parsed.status, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (parsed.honeypot) {
          return Response.json({ ok: true }, {
            status: 200, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const result = await submitPublicApplication({
          fields: parsed.fields,
          env,
          fetchImpl,
        });
        return Response.json(
          result.ok
            ? { ok: true, message: "Your application has been received by Job Grid." }
            : { error: result.error },
          { status: result.status, headers: { ...NO_STORE, ...cors.headers } },
        );
      }

      // CV access is restricted to reviewers/system admins and audited before link release.
      const cvRouteMatch = new RegExp("^/api/applications/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/cv-link$", "i").exec(url.pathname);
      if (cvRouteMatch) {
        if (request.method !== "POST") {
          return Response.json({ error: "method_not_allowed" }, {
            status: 405, headers: { ...NO_STORE, ...cors.headers, Allow: "POST" }
          });
        }
        const applicationId = cvRouteMatch[1].toLowerCase();
        let auth;
        try {
          auth = authByEnv.get(env);
          if (!auth) { auth = createAuth(env); authByEnv.set(env, auth); }
        } catch {
          return Response.json({ error: "manager_auth_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        let result;
        try { result = await auth.authorize(request, "applications:cv:read"); }
        catch {
          return Response.json({ error: "manager_auth_unavailable" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!result?.principal?.sub || typeof result.principal.sub !== "string") {
          return Response.json({ error: "unauthorized" }, {
            status: 401, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (result.allowed !== true || !Array.isArray(result.roles) ||
            result.roles.length === 0 ||
            result.roles.some(role => typeof role !== "string" || !Object.hasOwn(ROLE_CAPABILITIES, role))) {
          return Response.json({ error: "staff_access_denied" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!["reviewer", "system_admin"].some(role => result.roles.includes(role))) {
          return Response.json({ error: "cv_access_denied" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.principal.sub)) {
          return Response.json({ error: "invalid_staff_identity" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const supabaseUrl = env?.SUPABASE_URL;
        const secretKey = env?.SUPABASE_SECRET_KEY;
        let base;
        try { base = new URL(supabaseUrl); } catch { base = null; }
        if (!base || base.protocol !== "https:" || !base.hostname.endsWith(".supabase.co") ||
            typeof secretKey !== "string" || !secretKey.startsWith("sb_secret_")) {
          return Response.json({ error: "manager_data_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const headers = {
          accept: "application/json", "content-type": "application/json",
          apikey: secretKey
        };
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const applicationQuery = new URL("/rest/v1/candidate_applications", base);
          applicationQuery.searchParams.set("select", "id,cv_storage_path");
          applicationQuery.searchParams.set("id", "eq." + applicationId);
          applicationQuery.searchParams.set("limit", "2");
          const applicationResponse = await fetchImpl(applicationQuery.href, {
            method: "GET", redirect: "error", signal: controller.signal,
            headers: { accept: "application/json", apikey: secretKey }
          });
          if (!applicationResponse?.ok || applicationResponse.redirected) {
            return Response.json({ error: "cv_access_unavailable" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          const rows = await applicationResponse.json();
          if (!Array.isArray(rows) || rows.length > 1 ||
              rows.some(row => !row || row.id !== applicationId ||
                typeof row.cv_storage_path !== "string" || !row.cv_storage_path)) {
            return Response.json({ error: "cv_not_available" }, {
              status: rows?.length === 0 ? 404 : 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          if (rows.length === 0) {
            return Response.json({ error: "cv_not_available" }, {
              status: 404, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          const storagePath = rows[0].cv_storage_path;
          const pathParts = storagePath.split("/");
          if (storagePath.length > 1024 || storagePath.startsWith("/") ||
              pathParts.some(part => !part || part === "." || part === ".." ||
                part.includes(String.fromCharCode(92)) ||
                /[\u0000-\u001f\u007f]/.test(part))) {
            return Response.json({ error: "cv_not_available" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          const encodedPath = pathParts.map(encodeURIComponent).join("/");
          const signUrl = new URL("/storage/v1/object/sign/candidate-cvs/" + encodedPath, base);
          const signResponse = await fetchImpl(signUrl.href, {
            method: "POST", redirect: "error", signal: controller.signal,
            headers,
            body: JSON.stringify({ expiresIn: 60 })
          });
          if (!signResponse?.ok || signResponse.redirected) {
            return Response.json({ error: "cv_link_unavailable" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          const signed = await signResponse.json();
          if (!signed || typeof signed.signedURL !== "string" || !signed.signedURL) {
            return Response.json({ error: "cv_link_unavailable" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          const signedUrl = new URL(signed.signedURL, base);
          if (signedUrl.origin !== base.origin ||
              !signedUrl.pathname.startsWith("/storage/v1/object/sign/candidate-cvs/")) {
            return Response.json({ error: "cv_link_unavailable" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          const auditResponse = await fetchImpl(new URL("/rest/v1/audit_logs", base).href, {
            method: "POST", redirect: "error", signal: controller.signal,
            headers: { ...headers, Prefer: "return=minimal" },
            body: JSON.stringify({
              actor_id: result.principal.sub,
              action: "candidate_cv_accessed",
              entity_type: "candidate_application",
              entity_id: applicationId,
              details: { expires_in_seconds: 60 }
            })
          });
          if (!auditResponse?.ok || auditResponse.redirected) {
            return Response.json({ error: "cv_access_audit_failed" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          return Response.json({ url: signedUrl.href, expires_in_seconds: 60 }, {
            headers: { ...NO_STORE, ...cors.headers }
          });
        } catch {
          return Response.json({ error: "cv_access_unavailable" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        } finally { clearTimeout(timer); }
      }

      // Status changes are restricted and committed with their audit event in one RPC transaction.
      const statusRouteMatch = new RegExp("^/api/applications/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/status$", "i").exec(url.pathname);
      if (statusRouteMatch) {
        if (request.method !== "POST") {
          return Response.json({ error: "method_not_allowed" }, {
            status: 405, headers: { ...NO_STORE, ...cors.headers, Allow: "POST" }
          });
        }
        const applicationId = statusRouteMatch[1].toLowerCase();
        if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) {
          return Response.json({ error: "content_type_required" }, {
            status: 415, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const declaredLength = Number(request.headers.get("content-length"));
        if (Number.isFinite(declaredLength) && declaredLength > 2048) {
          return Response.json({ error: "request_too_large" }, {
            status: 413, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        let body;
        try {
          const raw = await request.text();
          if (new TextEncoder().encode(raw).byteLength > 2048) {
            return Response.json({ error: "request_too_large" }, {
              status: 413, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          body = JSON.parse(raw);
        } catch {
          return Response.json({ error: "invalid_request" }, {
            status: 400, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!body || typeof body !== "object" || Array.isArray(body) ||
            Object.keys(body).length !== 1 || !Object.hasOwn(body, "status") ||
            typeof body.status !== "string") {
          return Response.json({ error: "invalid_request" }, {
            status: 400, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const validStatuses = new Set([
          "submitted", "under_review", "shortlisted", "matched", "referred",
          "interview", "placed", "rejected", "withdrawn"
        ]);
        if (!validStatuses.has(body.status)) {
          return Response.json({ error: "invalid_application_status" }, {
            status: 422, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        let auth;
        try {
          auth = authByEnv.get(env);
          if (!auth) { auth = createAuth(env); authByEnv.set(env, auth); }
        } catch {
          return Response.json({ error: "manager_auth_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        let result;
        try { result = await auth.authorize(request, "applications:update"); }
        catch {
          return Response.json({ error: "manager_auth_unavailable" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!result?.principal?.sub || typeof result.principal.sub !== "string") {
          return Response.json({ error: "unauthorized" }, {
            status: 401, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (result.allowed !== true || !Array.isArray(result.roles) ||
            result.roles.length === 0 ||
            result.roles.some(role => typeof role !== "string" || !Object.hasOwn(ROLE_CAPABILITIES, role))) {
          return Response.json({ error: "staff_access_denied" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.principal.sub)) {
          return Response.json({ error: "invalid_staff_identity" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const supabaseUrl = env?.SUPABASE_URL;
        const secretKey = env?.SUPABASE_SECRET_KEY;
        let base;
        try { base = new URL(supabaseUrl); } catch { base = null; }
        if (!base || base.protocol !== "https:" || !base.hostname.endsWith(".supabase.co") ||
            typeof secretKey !== "string" || !secretKey.startsWith("sb_secret_")) {
          return Response.json({ error: "manager_data_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const rpcUrl = new URL("/rest/v1/rpc/manager_staff_application_set_status", base);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const upstream = await fetchImpl(rpcUrl.href, {
            method: "POST", redirect: "error", signal: controller.signal,
            headers: {
              accept: "application/json", "content-type": "application/json",
              apikey: secretKey
            },
            body: JSON.stringify({
              p_actor_id: result.principal.sub,
              p_application_id: applicationId,
              p_status: body.status
            })
          });
          if (!upstream?.ok || upstream.redirected) {
            let upstreamError = null;
            try { upstreamError = await upstream.clone().json(); } catch {}
            const code = typeof upstreamError?.code === "string" ? upstreamError.code : "";
            if (code === "PGRST202" || code === "PGRST204") {
              return Response.json({ error: "status_service_not_ready" }, {
                status: 503, headers: { ...NO_STORE, ...cors.headers }
              });
            }
            if (upstream.status === 403 || code === "42501") {
              return Response.json({ error: "staff_access_denied" }, {
                status: 403, headers: { ...NO_STORE, ...cors.headers }
              });
            }
            if (code === "P0002") {
              return Response.json({ error: "application_not_found" }, {
                status: 404, headers: { ...NO_STORE, ...cors.headers }
              });
            }
            return Response.json({ error: "status_update_failed" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          return Response.json({ ok: true }, {
            headers: { ...NO_STORE, ...cors.headers }
          });
        } catch {
          return Response.json({ error: "status_update_failed" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        } finally { clearTimeout(timer); }
      }

      // Internal notes are written only through a transactional, audited RPC.
      const noteRouteMatch = /^\/api\/applications\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/notes$/i.exec(url.pathname);
      if (noteRouteMatch) {
        if (request.method !== "POST") {
          return Response.json({ error: "method_not_allowed" }, {
            status: 405, headers: { ...NO_STORE, ...cors.headers, Allow: "POST" }
          });
        }
        const applicationId = noteRouteMatch[1].toLowerCase();
        if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) {
          return Response.json({ error: "content_type_required" }, {
            status: 415, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const declaredLength = Number(request.headers.get("content-length"));
        if (Number.isFinite(declaredLength) && declaredLength > 12 * 1024) {
          return Response.json({ error: "request_too_large" }, {
            status: 413, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        let body;
        try {
          const raw = await request.text();
          if (new TextEncoder().encode(raw).byteLength > 12 * 1024) {
            return Response.json({ error: "request_too_large" }, {
              status: 413, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          body = JSON.parse(raw);
        } catch {
          return Response.json({ error: "invalid_request" }, {
            status: 400, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!body || typeof body !== "object" || Array.isArray(body) ||
            Object.keys(body).length !== 1 || !Object.hasOwn(body, "note") ||
            typeof body.note !== "string") {
          return Response.json({ error: "invalid_request" }, {
            status: 400, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const note = body.note.trim();
        if (note.length < 1 || note.length > 5000) {
          return Response.json({ error: "invalid_note" }, {
            status: 422, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        let auth;
        try {
          auth = authByEnv.get(env);
          if (!auth) { auth = createAuth(env); authByEnv.set(env, auth); }
        } catch {
          return Response.json({ error: "manager_auth_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        let result;
        try { result = await auth.authorize(request, "applications:notes:write"); }
        catch {
          return Response.json({ error: "manager_auth_unavailable" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!result?.principal?.sub || typeof result.principal.sub !== "string") {
          return Response.json({ error: "unauthorized" }, {
            status: 401, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (result.allowed !== true || !Array.isArray(result.roles) ||
            result.roles.length === 0 ||
            result.roles.some(role => typeof role !== "string" || !Object.hasOwn(ROLE_CAPABILITIES, role))) {
          return Response.json({ error: "staff_access_denied" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.principal.sub)) {
          return Response.json({ error: "invalid_staff_identity" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const supabaseUrl = env?.SUPABASE_URL;
        const secretKey = env?.SUPABASE_SECRET_KEY;
        let base;
        try { base = new URL(supabaseUrl); } catch { base = null; }
        if (!base || base.protocol !== "https:" || !base.hostname.endsWith(".supabase.co") ||
            typeof secretKey !== "string" || !secretKey.startsWith("sb_secret_")) {
          return Response.json({ error: "manager_data_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const rpcUrl = new URL("/rest/v1/rpc/manager_staff_application_add_note", base);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const upstream = await fetchImpl(rpcUrl.href, {
            method: "POST", redirect: "error", signal: controller.signal,
            headers: {
              accept: "application/json", "content-type": "application/json",
              apikey: secretKey
            },
            body: JSON.stringify({
              p_actor_id: result.principal.sub,
              p_application_id: applicationId,
              p_note: note
            })
          });
          if (!upstream?.ok || upstream.redirected) {
            let upstreamError = null;
            try { upstreamError = await upstream.clone().json(); } catch {}
            const code = typeof upstreamError?.code === "string" ? upstreamError.code : "";
            if (code === "PGRST202" || code === "PGRST204") {
              return Response.json({ error: "notes_service_not_ready" }, {
                status: 503, headers: { ...NO_STORE, ...cors.headers }
              });
            }
            if (upstream.status === 403 || code === "42501") {
              return Response.json({ error: "staff_access_denied" }, {
                status: 403, headers: { ...NO_STORE, ...cors.headers }
              });
            }
            if (code === "P0002") {
              return Response.json({ error: "application_not_found" }, {
                status: 404, headers: { ...NO_STORE, ...cors.headers }
              });
            }
            return Response.json({ error: "note_save_failed" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          if (!upstream?.ok || upstream.redirected) {
            return Response.json({ error: "note_save_failed" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          return Response.json({ ok: true }, {
            headers: { ...NO_STORE, ...cors.headers }
          });
        } catch {
          return Response.json({ error: "note_save_failed" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        } finally { clearTimeout(timer); }
      }

      // Application detail is fetched and audited in one database transaction.
      const applicationDetailMatch = new RegExp("^/api/applications/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$", "i").exec(url.pathname);
      if (applicationDetailMatch) {
        if (request.method !== "GET") {
          return Response.json({ error: "method_not_allowed" }, {
            status: 405, headers: { ...NO_STORE, ...cors.headers, Allow: "GET" }
          });
        }
        const applicationId = applicationDetailMatch[1].toLowerCase();
        let auth;
        try {
          auth = authByEnv.get(env);
          if (!auth) { auth = createAuth(env); authByEnv.set(env, auth); }
        } catch {
          return Response.json({ error: "manager_auth_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        let result;
        try { result = await auth.authorize(request, "applications:read"); }
        catch {
          return Response.json({ error: "manager_auth_unavailable" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!result?.principal?.sub || typeof result.principal.sub !== "string") {
          return Response.json({ error: "unauthorized" }, {
            status: 401, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (result.allowed !== true || !Array.isArray(result.roles) ||
            result.roles.length === 0 ||
            result.roles.some(role => typeof role !== "string" || !Object.hasOwn(ROLE_CAPABILITIES, role))) {
          return Response.json({ error: "staff_access_denied" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.principal.sub)) {
          return Response.json({ error: "invalid_staff_identity" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const supabaseUrl = env?.SUPABASE_URL;
        const secretKey = env?.SUPABASE_SECRET_KEY;
        let base;
        try { base = new URL(supabaseUrl); } catch { base = null; }
        if (!base || base.protocol !== "https:" || !base.hostname.endsWith(".supabase.co") ||
            typeof secretKey !== "string" || !secretKey.startsWith("sb_secret_")) {
          return Response.json({ error: "manager_data_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const rpcUrl = new URL("/rest/v1/rpc/manager_staff_application_read_detail", base);
          const upstream = await fetchImpl(rpcUrl.href, {
            method: "POST", redirect: "error", signal: controller.signal,
            headers: {
              accept: "application/json", "content-type": "application/json",
              apikey: secretKey
            },
            body: JSON.stringify({
              p_actor_id: result.principal.sub,
              p_application_id: applicationId
            })
          });
          if (!upstream?.ok || upstream.redirected) {
            let upstreamError = null;
            try { upstreamError = await upstream.clone().json(); } catch {}
            const code = typeof upstreamError?.code === "string" ? upstreamError.code : "";
            if (code === "PGRST202" || code === "PGRST204") {
              return Response.json({ error: "application_audit_service_not_ready" }, {
                status: 503, headers: { ...NO_STORE, ...cors.headers }
              });
            }
            if (upstream.status === 403 || code === "42501") {
              return Response.json({ error: "staff_access_denied" }, {
                status: 403, headers: { ...NO_STORE, ...cors.headers }
              });
            }
            if (code === "P0002") {
              return Response.json({ error: "application_not_found" }, {
                status: 404, headers: { ...NO_STORE, ...cors.headers }
              });
            }
            return Response.json({ error: "application_unavailable" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          const application = await upstream.json();
          if (!application || typeof application !== "object" ||
              application.id !== applicationId ||
              typeof application.has_cv !== "boolean") {
            return Response.json({ error: "application_response_invalid" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          return Response.json({ application }, {
            headers: { ...NO_STORE, ...cors.headers }
          });
        } catch {
          return Response.json({ error: "application_unavailable" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        } finally { clearTimeout(timer); }
      }

      // Read-only, bounded applications list. All fields and filters are server-owned.
      if (url.pathname === "/api/applications") {
        if (request.method !== "GET") {
          return Response.json({ error: "method_not_allowed" }, {
            status: 405, headers: { ...NO_STORE, ...cors.headers, Allow: "GET" }
          });
        }
        const page = parseApplicationPageRequest(url.searchParams);
        if (!page.ok) {
          return Response.json({ error: page.error }, {
            status: 400, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        let auth;
        try {
          auth = authByEnv.get(env);
          if (!auth) { auth = createAuth(env); authByEnv.set(env, auth); }
        } catch {
          return Response.json({ error: "manager_auth_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        let result;
        try { result = await auth.authorize(request, "applications:read"); }
        catch {
          return Response.json({ error: "manager_auth_unavailable" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!result?.principal?.sub || typeof result.principal.sub !== "string") {
          return Response.json({ error: "unauthorized" }, {
            status: 401, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (result.allowed !== true || !Array.isArray(result.roles) ||
            result.roles.length === 0 ||
            result.roles.some(role => typeof role !== "string" || !Object.hasOwn(ROLE_CAPABILITIES, role))) {
          return Response.json({ error: "staff_access_denied" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const supabaseUrl = env?.SUPABASE_URL;
        const secretKey = env?.SUPABASE_SECRET_KEY;
        let base;
        try { base = new URL(supabaseUrl); } catch { base = null; }
        if (!base || base.protocol !== "https:" || !base.hostname.endsWith(".supabase.co") ||
            typeof secretKey !== "string" || !secretKey.startsWith("sb_secret_")) {
          return Response.json({ error: "manager_data_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.principal.sub)) {
          return Response.json({ error: "invalid_staff_identity" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const rpcUrl = new URL("/rest/v1/rpc/manager_staff_application_list_page", base);
          const upstream = await fetchImpl(rpcUrl.href, {
            method: "POST", redirect: "error", signal: controller.signal,
            headers: {
              accept: "application/json", "content-type": "application/json",
              apikey: secretKey
            },
            body: JSON.stringify({
              p_actor_id: result.principal.sub,
              p_limit: page.limit,
              p_cursor_submitted_at: page.cursor?.submitted_at ?? null,
              p_cursor_id: page.cursor?.id ?? null
            })
          });
          if (!upstream?.ok || upstream.redirected) {
            let upstreamError = null;
            try { upstreamError = await upstream.clone().json(); } catch {}
            const code = typeof upstreamError?.code === "string" ? upstreamError.code : "";
            if (code === "PGRST202" || code === "PGRST204") {
              return Response.json({ error: "application_audit_service_not_ready" }, {
                status: 503, headers: { ...NO_STORE, ...cors.headers }
              });
            }
            if (upstream.status === 403 || code === "42501") {
              return Response.json({ error: "staff_access_denied" }, {
                status: 403, headers: { ...NO_STORE, ...cors.headers }
              });
            }
            return Response.json({ error: "applications_unavailable" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          const resultPage = await upstream.json();
          const applications = resultPage?.applications;
          if (!resultPage || !Array.isArray(applications) ||
              applications.length > page.limit ||
              typeof resultPage.has_more !== "boolean" ||
              applications.some(row => !row || typeof row.id !== "string" ||
                typeof row.submitted_at !== "string" || typeof row.has_cv !== "boolean" ||
                Object.hasOwn(row, "cv_storage_path"))) {
            return Response.json({ error: "applications_response_invalid" }, {
              status: 503, headers: { ...NO_STORE, ...cors.headers }
            });
          }
          return Response.json({
            applications,
            next_cursor: resultPage.has_more && applications.length
              ? createApplicationPageCursor(applications[applications.length - 1])
              : null
          }, { headers: { ...NO_STORE, ...cors.headers } });
        } catch {
          return Response.json({ error: "applications_unavailable" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        } finally { clearTimeout(timer); }
      }

      // Read-only identity check. No application, CV, or profile data is returned.
      if (url.pathname === "/api/staff/session") {
        if (request.method !== "GET") {
          return Response.json({ error: "method_not_allowed" }, {
            status: 405, headers: { ...NO_STORE, ...cors.headers, Allow: "GET" }
          });
        }

        let auth;
        try {
          auth = authByEnv.get(env);
          if (!auth) {
            auth = createAuth(env);
            authByEnv.set(env, auth);
          }
        } catch {
          return Response.json({ error: "manager_auth_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }

        let result;
        try {
          result = await auth.authorize(request, "applications:read");
        } catch {
          // Fail closed without returning upstream auth, JWKS, or database details.
          return Response.json({ error: "manager_auth_unavailable" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!result || !result.principal || typeof result.principal.sub !== "string" || !result.principal.sub.trim()) {
          return Response.json({ error: "unauthorized" }, {
            status: 401, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (result.allowed !== true || !Array.isArray(result.roles) ||
            result.roles.length === 0 ||
            result.roles.some(role => typeof role !== "string" || !Object.hasOwn(ROLE_CAPABILITIES, role))) {
          return Response.json({ error: "staff_access_denied" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        return Response.json({
          authenticated: true,
          staff: true,
          roles: result.roles
        }, { headers: { ...NO_STORE, ...cors.headers } });
      }

      if (isApi) {
        return Response.json(
          { error: "manager_api_not_configured" },
          { status: 503, headers: { ...NO_STORE, ...cors.headers } },
        );
      }

      return Response.json({ error: "not_found" }, {
        status: 404, headers: NO_STORE
      });
    },
  };
}

export default createWorker();
