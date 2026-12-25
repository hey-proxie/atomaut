// @ts-check
/**
 * Grafana's firing alerts, as items of `needs_attention` (HEY-289). The alerts of one failure (its host, unit and kind) are one item, whichever rules fire: it is opened by the first, kept while any fires, and
 * gone with the last, because each sweep replaces the whole list.
 * @module
 */
import { readFileSync } from "node:fs";
import { groupBy } from "../../lib/group-by.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";

export type Alert = Readonly<{ state: string; labels: Readonly<Record<string, string>>; annotations?: Readonly<Record<string, string>>; activeAt?: string }>;

const READ_MS = 10_000;

/** A state is `Alerting`, `Normal`, `Pending`, `Error` or `NoData`, with a reason after some: everything but the first two is something to look at, by an alert's `state`. */
const isQuiet = ({ state }: Alert): boolean => /^(normal|pending)/i.test(state);

/** The alerts firing at `grafana`, read with the token in `tokenFile`. THROWS a sentence when the token cannot be read or Grafana does not answer with its list. */
export async function firingAlerts({ grafana, tokenFile }: Readonly<{ grafana: string; tokenFile: string }>): Promise<Alert[]> {
  const token = readFileSync(tokenFile, "utf8").trim();
  const response = await fetch(`${grafana}/api/prometheus/grafana/api/v1/alerts`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(READ_MS) });
  if (!response.ok) throw new Error(`${grafana} answered ${response.status}`);
  const answer = (await response.json()) as { data?: { alerts?: Alert[] } };
  const alerts = answer.data?.alerts;
  if (!Array.isArray(alerts)) throw new Error(`${grafana} answered with no list of alerts`);
  return alerts.filter((alert) => !isQuiet(alert));
}

/**
 * A rule Grafana could not run says nothing of a host: it is one failure for each rule. Its alert's `state` is `Error`, named in its `labels` by the rule's title, and as `DatasourceError` when it is sent on,
 * with the title as `rulename`.
 */
const isUnevaluated = ({ state, labels }: Alert): boolean => /^error/i.test(state) || labels.alertname === "DatasourceError";

const ruleOf = ({ labels }: Alert): string | undefined => labels.rulename ?? labels.alertname;

const identityOf = (alert: Alert): string => (isUnevaluated(alert) ? `rule ${ruleOf(alert)}` : [alert.labels.host, alert.labels.unit, alert.labels.kind].join(" "));

const reasonOf = (alert: Alert): string => {
  if (isUnevaluated(alert)) return `the monitoring rule "${ruleOf(alert)}" could not be run, so what it watches for is not seen`;
  return alert.annotations?.summary ?? `${alert.labels.unit} on ${alert.labels.host} has a firing alert: ${alert.labels.alertname}`;
};

/** When an alert began to fire (`activeAt`), in ms, or null when Grafana does not say. */
const sinceOf = ({ activeAt }: Alert): number | null => {
  const at = Date.parse(activeAt ?? "");
  return Number.isNaN(at) ? null : at;
};

/** One signal for each failure of `alerts`, in the order of their identities; `act` is what acts on each. PURE. */
export function alertSignals(alerts: readonly Alert[], act: string): BoardSignal[] {
  const byIdentity = groupBy(alerts, identityOf);
  return [...byIdentity].sort(([a], [b]) => (a < b ? -1 : 1)).map(([identity, same]) => {
    const since = same.map(sinceOf).filter((at) => at !== null);
    const reasons = [...new Set(same.map(reasonOf))].sort();
    return { kind: "failure-repeats", key: null, reason: reasons.join("; "), since: since.length === 0 ? null : Math.min(...since), act, target: identity };
  });
}
