const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 50;
const MAX_CURSOR_LENGTH = 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TIMESTAMP_PATTERN = /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,6})?(?:Z|[+-](?:0\\d|1\\d|2[0-3]):[0-5]\\d)$/;

/**
 * Parse a bounded keyset page request.
 *
 * Cursor format is intentionally opaque to API clients:
 * base64url(JSON({ v: 1, submitted_at: ISO-8601, id: UUID })).
 * It contains ordering keys only, never personal data or storage paths.
 * The database query must still bind the cursor to a fixed server-owned
 * sort order: submitted_at DESC, id DESC.
 */
export function parseApplicationPageRequest(searchParams) {
  if (!searchParams || typeof searchParams.get !== "function") {
    return { ok: false, error: "invalid_query" };
  }

  const rawLimit = searchParams.get("limit");
  let limit = DEFAULT_LIMIT;
  if (rawLimit !== null) {
    if (!/^(?:[1-9][0-9]{0,2})$/.test(rawLimit)) {
      return { ok: false, error: "invalid_limit" };
    }
    limit = Number(rawLimit);
    if (!Number.isSafeInteger(limit) || limit < 1) {
      return { ok: false, error: "invalid_limit" };
    }
    limit = Math.min(limit, MAX_LIMIT);
  }

  const cursor = searchParams.get("cursor");
  if (cursor === null || cursor === "") {
    return { ok: true, limit, cursor: null };
  }
  if (cursor.length > MAX_CURSOR_LENGTH ||
      !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    return { ok: false, error: "invalid_cursor" };
  }

  let decoded;
  try {
    const padded = cursor.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - cursor.length % 4) % 4);
    decoded = JSON.parse(atob(padded));
  } catch {
    return { ok: false, error: "invalid_cursor" };
  }

  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded) ||
      decoded.v !== 1 ||
      typeof decoded.submitted_at !== "string" ||
      typeof decoded.id !== "string" ||
      !UUID_PATTERN.test(decoded.id)) {
    return { ok: false, error: "invalid_cursor" };
  }

  const timestamp = Date.parse(decoded.submitted_at);
  if (!TIMESTAMP_PATTERN.test(decoded.submitted_at) || !Number.isFinite(timestamp)) {
    return { ok: false, error: "invalid_cursor" };
  }

  const keys = Object.keys(decoded).sort();
  if (keys.join(",") !== "id,submitted_at,v") {
    return { ok: false, error: "invalid_cursor" };
  }

  return {
    ok: true,
    limit,
    cursor: {
      submitted_at: decoded.submitted_at,
      id: decoded.id.toLowerCase()
    }
  };
}

/** Encode only trusted database ordering keys into the next-page cursor. */
export function createApplicationPageCursor(row) {
  if (!row || typeof row.submitted_at !== "string" ||
      typeof row.id !== "string" || !UUID_PATTERN.test(row.id)) {
    throw new Error("invalid_application_page_row");
  }
  const timestamp = Date.parse(row.submitted_at);
  if (!TIMESTAMP_PATTERN.test(row.submitted_at) || !Number.isFinite(timestamp)) {
    throw new Error("invalid_application_page_row");
  }
  const payload = JSON.stringify({
    v: 1,
    submitted_at: row.submitted_at,
    id: row.id.toLowerCase()
  });
  return btoa(payload).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
