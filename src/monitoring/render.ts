/**
 * The files the installer writes, from the templates in `host/monitoring/`.
 * @module
 */
import { readFileSync } from "node:fs";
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

/** The file `template` of `host/monitoring/` with each `@NAME@` replaced from `values`. A name with no value is an error, so no half-rendered file is installed. */
function filled(template: string, values: Record<string, string>): string {
  return readFileSync(`${MONITORING_DIR}/${template}`, "utf8").replaceAll(/@([A-Z_]+)@/g, (placeholder, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`${template}: nothing to put in ${placeholder}`);
    return value;
  });
}
