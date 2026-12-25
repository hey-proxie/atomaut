/**
 * The Viewer token the board reads the firing alerts with (`tickets.monitoring.tokenFile`, HEY-289): made by the store's install, kept in a mode-600 file and never printed. A Viewer can change nothing in Grafana.
 * @module
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { ServiceAccount, ServiceAccountSearch, TokenAnswer } from "./viewer-token.types.ts";

const ACCOUNT = "atomaut-board";
/** Grafana downloads its data source before it answers on a first start. */
const START_MS = 180_000;
const POLL_MS = 2_000;

export const viewerTokenFile = (directory: string): string => join(directory, "viewer_token");

/**
 * Leave a working Viewer token of the Grafana at `grafana` in `directory`, whose `admin_password` file signs in to make one. A token that still works is kept. Grafana is given `waitMs` to start. THROWS when Grafana does not start or refuses the
 * password, which a person may have changed since.
 */
export async function makeViewerToken(directory: string, grafana: string, waitMs: number = START_MS): Promise<void> {
  await untilHealthy(grafana, waitMs);
  const file = viewerTokenFile(directory);
  if (existsSync(file) && (await isWorking(grafana, readFileSync(file, "utf8").trim()))) return;
  const admin = `Basic ${Buffer.from(`admin:${readFileSync(join(directory, "admin_password"), "utf8")}`).toString("base64")}`;
  const id = await accountId(grafana, admin);
  const { key } = await ask<TokenAnswer>(`${grafana}/api/serviceaccounts/${id}/tokens`, admin, { name: `board-${Date.now()}` });
  writeFileSync(file, key, { mode: 0o600 });
  chmodSync(file, 0o600);
}

async function untilHealthy(grafana: string, waitMs: number): Promise<void> {
  const deadline = Date.now() + waitMs;
  while (!(await isHealthy(grafana))) {
    if (Date.now() > deadline) throw new Error(`Grafana at ${grafana} did not answer in ${waitMs / 1000} s`);
    await sleep(POLL_MS);
  }
}

async function isHealthy(grafana: string): Promise<boolean> {
  try {
    const response = await fetch(`${grafana}/api/health`);
    return response.ok;
  } catch {
    return false;
  }
}

const isWorking = async (grafana: string, token: string): Promise<boolean> => {
  const response = await fetch(`${grafana}/api/org`, { headers: { authorization: `Bearer ${token}` } });
  return response.ok;
};

/** The id of the board's service account at `grafana`, asked as `admin`, made with the Viewer role when there is none. */
async function accountId(grafana: string, admin: string): Promise<number> {
  const found = await ask<ServiceAccountSearch>(`${grafana}/api/serviceaccounts/search?query=${ACCOUNT}`, admin);
  const account = found.serviceAccounts.find(({ name }) => name === ACCOUNT);
  if (account !== undefined) return account.id;
  const made = await ask<ServiceAccount>(`${grafana}/api/serviceaccounts`, admin, { name: ACCOUNT, role: "Viewer" });
  return made.id;
}

/** What Grafana answers `url`, asked as `authorization`: a read, or a write of `body`. */
async function ask<T>(url: string, authorization: string, body?: object): Promise<T> {
  const headers = { authorization, "content-type": "application/json" };
  const response = await fetch(url, body === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return (await response.json()) as T;
}
