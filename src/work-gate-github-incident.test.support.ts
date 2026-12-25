/** Test support: the status page's `summary.json` that `work-gate-github-incident.test.ts` and its end-to-end file serve and read. */
/**
 * The three components the row names, each `operational` unless a test says otherwise, as `summary.json` carries them.
 * @param actions the status the Actions component reports
 * @param extra fields spread over the summary last, so they replace its own, such as the incidents
 */
// eslint-disable-next-line unicorn/prefer-options-parameter -- summary("on_fire") and summary("operational", { incidents: [] }) are called by work-gate-github-incident.test.ts, outside this chunk; the two leading arguments stay positional until that file moves too
export const summary = (actions = "degraded_performance", extra: Record<string, unknown> = {}) => JSON.stringify({
  components: [{ name: "Actions", status: actions }, { name: "API Requests", status: "operational" }, { name: "Git Operations", status: "operational" },
    { name: "Copilot", status: "major_outage" }],
  incidents: [{ id: "3q1yb5m7ltvb", name: "Incident with Actions", status: "investigating", components: [{ name: "Actions" }] }], ...extra,
});
