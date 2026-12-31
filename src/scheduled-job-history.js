export function classifyScheduledOutcome(name, result) {
  if (result && typeof result === "object") {
    if (result.due === false || (typeof result.due === "number" && result.due === 0) ||
        (result.checked === 0 && Number(result.failed || 0) === 0)) {
      return { name, status: "skipped", reason: "No due work was found." };
    }
    if (result.due === true && result.claimed === false) {
      return { name, status: "skipped", reason: "Another worker already owns this work item." };
    }
    if (typeof result.reason === "string" && result.reason) {
      return { name, status: "failed", reason: result.reason.slice(0, 1000) };
    }
    if (Array.isArray(result.outcomes)) {
      const retryable = result.outcomes.filter(item =>
        ["failed", "retry_pending", "retry", "blocked", "pending", "processing", "in_progress", "provisioning_lease_lost"].includes(String(item?.status || "").toLowerCase())
      );
      const skipped = result.outcomes.filter(item => item?.status === "skipped");
      if (retryable.length) return {
        name, status: "failed",
        reason: retryable.map(item => item.reason || item.name || item.broadcastId || "subtask requires retry").join("; ").slice(0, 1000)
      };
      if (skipped.length === result.outcomes.length) return { name, status: "skipped", reason: "All child tasks were skipped." };
    }
    if (["retry_pending", "retry", "blocked", "failed", "pending", "processing", "in_progress"].includes(String(result.status || "").toLowerCase())) {
      return { name, status: "failed", reason: String(result.reason || result.errorCode || "The task remains pending and will need retry.").slice(0, 1000) };
    }
    for (const key of ["failed", "blocked", "retryPending", "retried", "dead"]) {
      if (Number(result[key] || 0) > 0) {
        return { name, status: "failed", reason: String(result.reason || (Number(result[key]) + " item(s) require retry or intervention.")).slice(0, 1000) };
      }
    }
    if (result.reconciledVisibility === false) {
      return { name, status: "failed", reason: String(result.errorCode || "Recording visibility reconciliation will retry.").slice(0, 1000) };
    }
    if (typeof result.checked === "number" && typeof result.cleaned === "number" && result.checked > result.cleaned) {
      return { name, status: "failed", reason: (result.checked - result.cleaned) + " Mux asset(s) still need cleanup and will retry." };
    }
    if (result.due === true && ["imported", "settled", "refunded"].some(key => result[key] === false)) {
      return { name, status: "failed", reason: String(result.reason || "Due work did not complete and will need retry.").slice(0, 1000) };
    }
    if (typeof result.processed === "number" && result.processed === 0) {
      return { name, status: "skipped", reason: "No due work was processed." };
    }
    if (typeof result.checked === "number" && result.checked === 0) {
      return { name, status: "skipped", reason: "No eligible assets were found." };
    }
  }
  if (typeof result === "number" && result === 0) {
    return { name, status: "skipped", reason: "No due work was processed." };
  }
  return { name, status: "succeeded" };
}

export async function recoverStaleScheduledRuns(env, nowIso, timeoutMs = 15 * 60 * 1000) {
  const cutoff = new Date(Date.parse(nowIso) - timeoutMs).toISOString();
  const result = await env.DB.prepare(
    "UPDATE scheduled_job_runs SET status='failed',finished_at=?, " +
    "duration_ms=MAX(0,CAST((julianday(?) - julianday(started_at))*86400000 AS INTEGER)), " +
    "details_json=? WHERE status='running' AND started_at<?"
  ).bind(
    nowIso,
    nowIso,
    JSON.stringify({ reason: "Previous scheduled invocation did not finalize within the recovery window." }),
    cutoff
  ).run();
  return Number(result?.meta?.changes || 0);
}
