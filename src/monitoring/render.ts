/**
 * The files the installer writes, from the templates in `host/monitoring/`.
 * @module
 */
import { readFileSync } from "node:fs";
import { parse, stringify } from "yaml";
import { MONITORING_DIR, type SecretPattern } from "./journal.ts";

export const INGEST_PORTS = { logs: 9428, metrics: 8428 } as const;
/** The store's write-only ports, which the tunnel carries a shipping host's `INGEST_PORTS` to. */
export const RECEIVE_PORTS = { logs: 9429, metrics: 8429 } as const;

interface Ports {
  logs: number;
  metrics: number;
}

export function vectorConfig(dataDir: string, patterns: readonly SecretPattern[], ports: Ports = INGEST_PORTS): string {
  return filled("vector/vector.yaml.in", {
    DATA_DIR: dataDir,
    HOLDS_NO_SECRET: holdsNoSecret(patterns),
    LOGS_PORT: String(ports.logs),
    METRICS_PORT: String(ports.metrics),
  });
}

export function receiveConfig(ports: Ports = INGEST_PORTS, receive: Ports = RECEIVE_PORTS): string {
  return filled("vector/receive.yaml.in", {
    LOGS_PORT: String(ports.logs),
    METRICS_PORT: String(ports.metrics),
    RECEIVE_LOGS_PORT: String(receive.logs),
    RECEIVE_METRICS_PORT: String(receive.metrics),
  });
}

/** Vector's condition, true for a line that matches none of `patterns`. A message that is not a string is matched as its JSON, so no shape of it passes unread. */
export function holdsNoSecret(patterns: readonly SecretPattern[]): string {
  const regexes = patterns.map((pattern) => `r'${pattern.ignoreCase ? "(?i)" : ""}${pattern.regex}'`);
  return `!match_any(string(.message) ?? encode_json(.message), [${regexes.join(", ")}])`;
}

export function serviceText(name: "monitoring-vector.service" | "monitoring-tunnel.service", values: Record<string, string>): string {
  return filled(`services/${name}.in`, values);
}

export interface TunnelScript {
  /** The first three numbers of the /24 to search for the shipping host; empty for the store's own. */
  network: string;
  /** The ports opened on the shipping host. */
  ports: Ports;
  /** The store's ports they are carried to. */
  receive: Ports;
}

/** `tunnel.sh`, which the tunnel's service runs: it searches `network`, and opens `ports` on the shipping host, carried to the store's `receive` ports. */
export function tunnelScript({ network, ports, receive }: TunnelScript = { network: "", ports: INGEST_PORTS, receive: RECEIVE_PORTS }): string {
  return filled("tunnel/tunnel.sh.in", {
    NETWORK: network,
    LOGS_PORT: String(ports.logs),
    METRICS_PORT: String(ports.metrics),
    RECEIVE_LOGS_PORT: String(receive.logs),
    RECEIVE_METRICS_PORT: String(receive.metrics),
  });
}

export interface TunnelLogin {
  hostName: string;
  user: string;
  port: string;
  /** The name the pinned key is filed under. */
  alias: string;
  /** The path of the tunnel's private key. */
  key: string;
}

/** The ssh settings the tunnel logs in with: `user` at `hostName` and `port`, with the private key at `key`, the host's pinned key filed under `alias`. */
export function tunnelSshConfig({ hostName, user, port, alias, key }: TunnelLogin): string {
  return filled("tunnel/tunnel.ssh_config.in", { HOST_NAME: hostName, USER: user, PORT: port, ALIAS: alias, KEY: key });
}

export interface ShouldRun {
  /** The unit's name after the project's prefix. */
  unit: string;
  /** How long it may go without a success: `26h`, `8d`. */
  within: string;
}

/** How far back a unit is looked for, which is all the store keeps. The rule's query sees only this range, whatever its own `_time` filters say. */
const LOOKBACK_DAYS = 30;
const LOOKBACK_SECONDS = LOOKBACK_DAYS * 86_400;
/** True for a row of query `A`: the queries keep only what must fire. */
const FIRES = { refId: "B", datasourceUid: "__expr__", model: { refId: "B", type: "threshold", expression: "A", conditions: [{ evaluator: { type: "gt", params: [0] } }] } };

/** The uids of the rules `units` make that the provisioning file `written` held and no longer should: Grafana keeps a rule that only disappears from its file. A uid once deleted stays listed, so that an install Grafana never started from loses nothing. */
export function removedRules(written: string, units: readonly ShouldRun[] = shouldHaveRun()): string[] {
  const { groups = [], deleteRules = [] } = parse(written) as { groups?: { rules: { uid: string }[] }[]; deleteRules?: { uid: string }[] };
  const kept = new Set(units.map(({ unit }) => uidOf(unit)));
  return [...groups.flatMap((group) => group.rules), ...deleteRules].map(({ uid }) => uid).filter((uid) => !kept.has(uid));
}

const uidOf = (unit: string): string => `should-run-${unit}`;

/** Grafana's provisioning file for the fourth rule, "should have happened": one rule for each of `units`, and the deletion of each uid of `removed`. */
export function shouldHaveRunRules(units: readonly ShouldRun[] = shouldHaveRun(), removed: readonly string[] = []): string {
  const deleteRules = removed.map((uid) => ({ orgId: 1, uid }));
  return stringify({ apiVersion: 1, ...(deleteRules.length === 0 ? {} : { deleteRules }), groups: [{ orgId: 1, name: "should-have-run", folder: "Monitoring", interval: "1m", rules: units.map(missedSuccessRule) }] });
}

const ABOUT_MISSED_SUCCESS = { for: "0s", labels: { rule: "should-have-run", kind: "no-success" } };

/** Fires for each host that has a line of `unit` older than `within`, and no `Finished` line of it since: a new store reports nothing, and a host that stops sending keeps its alerts. */
function missedSuccessRule({ unit, within }: ShouldRun): object {
  return {
    uid: uidOf(unit),
    title: `${unit} has not succeeded in ${within}`,
    condition: "B",
    noDataState: "OK",
    execErrState: "Error",
    ...ABOUT_MISSED_SUCCESS,
    annotations: { summary: `{{ $labels.unit }} on {{ $labels.host }} has not succeeded in ${within}` },
    data: [missedSuccessQuery({ unit, within }), FIRES],
  };
}

function missedSuccessQuery({ unit, within }: ShouldRun): object {
  if (!/^\d+[hd]$/.test(within)) throw new Error(`should-have-run.yaml: ${unit} is within ${within}, which is not hours (h) or days (d)`);
  const expr = `_time:${LOOKBACK_DAYS}d unit:~"^[A-Za-z0-9_.-]+-${unit}\\\\.service$" `
    + `| stats by (host, unit) count() if (_time:${LOOKBACK_DAYS}d offset ${within}) older, count() if (event:=started _msg:~"^Finished " _time:${within}) successes `
    + "| filter older:>0 successes:=0 | fields host, unit, older";
  return { refId: "A", datasourceUid: "victorialogs", relativeTimeRange: { from: LOOKBACK_SECONDS, to: 0 }, model: { refId: "A", queryType: "stats", expr } };
}

export function shouldHaveRun(): ShouldRun[] {
  return parse(readFileSync(`${MONITORING_DIR}/should-have-run.yaml`, "utf8")) as ShouldRun[];
}

/** The file `template` of `host/monitoring/` with each `@NAME@` replaced from `values`. A name with no value is an error, so no half-rendered file is installed. */
function filled(template: string, values: Record<string, string>): string {
  return readFileSync(`${MONITORING_DIR}/${template}`, "utf8").replaceAll(/@([A-Z_]+)@/g, (placeholder, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`${template}: nothing to put in ${placeholder}`);
    return value;
  });
}
