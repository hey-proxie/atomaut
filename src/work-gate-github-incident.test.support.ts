import type { SummaryOptions } from "./work-gate-github-incident.test.support.types.ts";

/** Test support: the status page's `summary.json` that `work-gate-github-incident.test.ts` and its end-to-end file serve and read. */
/**
 * The three components the row names, each `operational` unless a test says otherwise, as `summary.json` carries them.
 * @param options the status the Actions component reports, and the fields spread over the summary
 * @param options.actions the status the Actions component reports
 * @param options.extra fields spread over the summary last, so they replace its own, such as the incidents
 */
export const summary = ({ actions = "degraded_performance", extra = {} }: SummaryOptions = {}) => JSON.stringify({
  components: [{ name: "Actions", status: actions }, { name: "API Requests", status: "operational" }, { name: "Git Operations", status: "operational" },
    { name: "Copilot", status: "major_outage" }],
  incidents: [{ id: "3q1yb5m7ltvb", name: "Incident with Actions", status: "investigating", components: [{ name: "Actions" }] }], ...extra,
});
