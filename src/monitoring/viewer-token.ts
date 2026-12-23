/**
 * The Viewer token the board reads the firing alerts with (`tickets.monitoring.tokenFile`, HEY-289): made by the store's install, kept in a mode-600 file and never printed. A Viewer can change nothing in Grafana.
 * @module
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const ACCOUNT = "atomaut-board";
/** Grafana downloads its data source before it answers on a first start. */
const START_MS = 180_000;
const POLL_MS = 2_000;

export const viewerTokenFile = (dir: string): string => join(dir, "viewer_token");

/**
 * Leave a working Viewer token of the Grafana at `grafana` in `dir`, whose `admin_password` file signs in to make one. A token that still works is kept. Grafana is given `waitMs` to start. THROWS when Grafana does not start or refuses the
 * password, which a person may have changed since.
 */
export async function makeViewerToken(dir: string, grafana: string, waitMs: number = START_MS): Promise<void> {
  await untilHealthy(grafana, waitMs);
  const file = viewerTokenFile(dir);
  if (existsSync(file) && (await works(grafana, readFileSync(file, "utf8").trim()))) return;
  const admin = `Basic ${Buffer.from(`admin:${readFileSync(join(dir, "admin_password"), "utf8")}`).toString("base64")}`;
  const id = await accountId(grafana, admin);
  const { key } = await ask<{ key: string }>(`${grafana}/api/serviceaccounts/${id}/tokens`, admin, { name: `board-${Date.now()}` });
  writeFileSync(file, key, { mode: 0o600 });
  chmodSync(file, 0o600);
}

async function untilHealthy(grafana: string, waitMs: number): Promise<void> {
  const deadline = Date.now() + waitMs;
  while (!(await fetch(`${grafana}/api/health`).then((response) => response.ok, () => false))) {
    if (Date.now() > deadline) throw new Error(`Grafana at ${grafana} did not answer in ${waitMs / 1000} s`);
    await sleep(POLL_MS);
  }
}

const works = async (grafana: string, token: string): Promise<boolean> => (await fetch(`${grafana}/api/org`, { headers: { authorization: `Bearer ${token}` } })).ok;

/** The id of the board's service account at `grafana`, asked as `admin`, made with the Viewer role when there is none. */
async function accountId(grafana: string, admin: string): Promise<number> {
  const found = await ask<{ serviceAccounts: { id: number; name: string }[] }>(`${grafana}/api/serviceaccounts/search?query=${ACCOUNT}`, admin);
  const account = found.serviceAccounts.find(({ name }) => name === ACCOUNT);
  return account?.id ?? (await ask<{ id: number }>(`${grafana}/api/serviceaccounts`, admin, { name: ACCOUNT, role: "Viewer" })).id;
}

/** What Grafana answers `url`, asked as `authorization`: a read, or a write of `body`. */
async function ask<T>(url: string, authorization: string, body?: object): Promise<T> {
  const headers = { authorization, "content-type": "application/json" };
  const response = await fetch(url, body === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return (await response.json()) as T;
}
