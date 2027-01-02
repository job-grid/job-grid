/**
 * Execute a staff mutation followed by its required audit write.
 *
 * The two operations are deliberately reported as separate stages: this helper
 * does not make them transactional. Callers must not imply rollback when the
 * mutation succeeds but the audit write fails.
 *
 * @param {{mutate: () => Promise<{error?: unknown}>, writeAudit: () => Promise<{error?: unknown}>}} input
 * @returns {Promise<{stage: "success" | "mutation_failed" | "audit_failed", error?: unknown}>}
 */
export async function runAuditedMutation({ mutate, writeAudit }) {
  let mutation;
  try {
    mutation = await mutate();
  } catch (error) {
    return { stage: "mutation_failed", error };
  }
  if (mutation?.error) {
    return { stage: "mutation_failed", error: mutation.error };
  }

  let audit;
  try {
    audit = await writeAudit();
  } catch (error) {
    return { stage: "audit_failed", error };
  }
  if (audit?.error) {
    return { stage: "audit_failed", error: audit.error };
  }

  return { stage: "success" };
}
