const DEFAULT_GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;
const OBJECT_PATH_PATTERN = /^(\d{4}-\d{2}-\d{2})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(pdf|doc|docx)$/i;

function isPlainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isValidTimestamp(value) {
  if (typeof value !== "string" ||
      !/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,9})?(?:Z|[+-](?:0\\d|1\\d|2[0-3]):[0-5]\\d)$/.test(value)) return false;
  return Number.isFinite(Date.parse(value));
}

function isValidDateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Pure, dry-run-only decision logic. It never accesses storage or a database.
 * referenceStatusByPath values must be "referenced", "unreferenced", or "unknown".
 */
export function evaluateCvOrphans({
  objects,
  scanComplete,
  referenceStatusByPath,
  now = Date.now(),
  gracePeriodMs = DEFAULT_GRACE_PERIOD_MS,
}) {
  if (!Array.isArray(objects) || typeof scanComplete !== "boolean" ||
      !isPlainRecord(referenceStatusByPath) ||
      !Number.isFinite(now) || !Number.isFinite(gracePeriodMs) || gracePeriodMs < 0) {
    throw new TypeError("invalid_reconciliation_input");
  }

  const pathCounts = new Map();
  for (const object of objects) {
    if (typeof object?.path === "string") {
      pathCounts.set(object.path, (pathCounts.get(object.path) || 0) + 1);
    }
  }

  const summary = {
    mode: "dry_run",
    scanComplete,
    scanned: objects.length,
    eligibleCount: 0,
    referencedCount: 0,
    tooNewCount: 0,
    indeterminateCount: 0,
    malformedCount: 0,
    duplicateCount: 0,
    deletionPerformed: false,
  };

  for (const object of objects) {
    if (!object || typeof object.path !== "string" ||
        typeof object.createdAt !== "string" ||
        !Number.isFinite(Date.parse(object.createdAt))) {
      summary.indeterminateCount += 1;
      continue;
    }

    const match = OBJECT_PATH_PATTERN.exec(object.path);
    if (!match || !isValidDateOnly(match[1])) {
      summary.malformedCount += 1;
      continue;
    }

    if (pathCounts.get(object.path) > 1) {
      summary.duplicateCount += 1;
      continue;
    }

    const createdAt = Date.parse(object.createdAt);
    if (createdAt > now || now - createdAt < gracePeriodMs) {
      summary.tooNewCount += 1;
      continue;
    }

    if (!scanComplete) {
      summary.indeterminateCount += 1;
      continue;
    }

    const referenceStatus = Object.hasOwn(referenceStatusByPath, object.path)
      ? referenceStatusByPath[object.path]
      : "unknown";
    if (referenceStatus === "referenced") {
      summary.referencedCount += 1;
    } else if (referenceStatus === "unreferenced") {
      summary.eligibleCount += 1;
    } else {
      summary.indeterminateCount += 1;
    }
  }

  return Object.freeze(summary);
}
