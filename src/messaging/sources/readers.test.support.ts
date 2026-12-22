/**
 * Split out of `src/messaging/sources/readers.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: CI_RUNS, DOWN, INCIDENTS, KEY, MINUTE, NOW, PULLS, REPO, TRUNK_RUNS, WAITING, annotationsPath, assertRedMainMessages, closedPulls, commentOf, commentsPath, directories, failingGithub, fakeGithub, fixRowIssue, freshDirectory, healthy, iso, jobsPath, linesLoggedByWatch, mirrorOf, mirrorWithDifference, observeHost, onRepo, readersFor, scratch, seconds, stateFileAged, systemdShow, trunkRun, waitingRow.
 */
// @ts-check

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeProvider } from "../fake-provider.ts";
import { createLedger } from "../ledger.ts";
import { HOST_SOURCES, runWatch } from "../watch.ts";
import { COMPLETION_FILE, writeCompletion } from "../../lib/tick-completion.ts";
import { observeIncidents } from "./incidents.ts";
import { createReaders } from "./readers.ts";
import { githubOverWorld, type RestDocuments } from "../github-over-world.test.support.ts";

export const REPO = "example/project";

export const MINUTE = 60_000;

export const NOW = Date.parse("2026-10-02T12:00:00Z");

export const iso = (/** @type {number} */ ms: number) => new Date(ms).toISOString();

export const scratch = mkdtempSync(join(tmpdir(), "messaging-readers-"));

export let directories = 0;

export const freshDirectory = () => mkdtempSync(join(scratch, `d${(directories += 1)}-`));

export /**
 * The `github` the readers read through is the REAL reader of the watch over the fake code host's world (`githubOverWorld`): the documents a case holds are SEEDED by the exact path the reader builds (the paths are the
 * constants below, so a reader that asks for another path is a 404 here), a path seeded with an `Error` is a read GitHub refuses, and `calls` is every path the code host was asked for. How `gh api <path>` is built and
 * parsed is the plugin's (`plugins/github/rows/messaging-rows.test.ts`).
 */
const fakeGithub = (documents: RestDocuments = {}) => githubOverWorld(documents);

export /** A code host that refuses every read, whatever the path (the world's `failures`). */
const failingGithub = () => githubOverWorld({}, (world) => world.failures.set("restGetAsync", DOWN));

export // The paths the readers ask for, each as `repos/<repo>/<tail>` (the recordings below are what GitHub answers for them).
const onRepo = (/** @type {string} */ tail: string) => `repos/${REPO}/${tail}`;

export const PULLS = onRepo("pulls?state=closed&base=main&sort=updated&direction=desc&per_page=30");

export const TRUNK_RUNS = onRepo("actions/workflows/trunk.yml/runs?branch=main&per_page=20");

export const CI_RUNS = onRepo("actions/runs?status=completed&per_page=20");

export const WAITING = onRepo("issues?labels=ready&state=open&per_page=100");

export const INCIDENTS = onRepo("issues?labels=incident&state=open&per_page=100");

export const jobsPath = (/** @type {number} */ id: number) => onRepo(`actions/runs/${id}/jobs?per_page=100`);

export const annotationsPath = (/** @type {number} */ job: number) => onRepo(`check-runs/${job}/annotations?per_page=100`);

export const commentsPath = (/** @type {number} */ number: number, /** @type {number} */ page: number) => onRepo(`issues/${number}/comments?per_page=100&page=${page}`);

export const DOWN = new Error("HTTP 502: Bad Gateway");

export const closedPulls = (/** @type {(string | null)[]} */ ...mergedAt: (string | null)[]) => mergedAt.map((merged_at, index) => ({ number: 900 - index, merged_at, updated_at: merged_at ?? "2026-10-01T00:00:00Z" }));

export const trunkRun = (/** @type {Record<string, unknown>} */ more: Record<string, unknown>) => ({
  id: 1, name: "trunk", status: "completed", conclusion: "success", head_sha: "0123456789abcdef0123456789abcdef01234567", created_at: iso(NOW - 40 * MINUTE),
  updated_at: iso(NOW - 31 * MINUTE), html_url: "https://github.example/example/project/actions/runs/1", event: "push", ...more,
});

export const systemdShow = (/** @type {Record<string, string>} */ properties: Record<string, string>) => Object.entries(properties).map(([key, value]) => `${key}=${value}`).join("\n") + "\n";

export const seconds = (/** @type {number} */ ms: number) => `@${Math.floor(ms / 1000)}`;

export const waitingRow = (/** @type {number} */ number: number, /** @type {string[]} */ labels: string[] = ["ready", "lane:any"]) => ({ number, labels: labels.map((name) => ({ name })) });

export function mirrorWithDifference(change: Record<string, unknown>) {
  const mirror = mirrorOf([["a11y-worker-5", "Windows", "1", "2"]]);
  Object.assign(mirror.record.differences[0], change);
  return mirror;
}

export async function observeHost(host: Parameters<typeof readersFor>[0]) {
  const { readers } = readersFor(host);
  return observeIncidents({ now: () => NOW, readers, log: () => {} });
}

export function stateFileAged(ageMinutes: number): string {
  const path = join(freshDirectory(), "fleet-watch-state.json");
  writeFileSync(path, "{}\n");
  utimesSync(path, (NOW - ageMinutes * MINUTE) / 1000, (NOW - ageMinutes * MINUTE) / 1000);
  return path;
}

export async function linesLoggedByWatch(fleetStatePath: string): Promise<string[]> {
  const { readers } = readersFor({ github: healthy(), fleetStatePath });
  const logged: string[] = [];
  const ledger = createLedger({ path: join(freshDirectory(), "ledger.jsonl"), now: () => NOW });
  await runWatch({ github: {}, provider: createFakeProvider(), ledger, now: () => NOW, repo: REPO, readers, summary: { at: "08:00", timezone: "Europe/London" }, sources: HOST_SOURCES, log: (line) => logged.push(line) });
  return logged;
}

export /** Every read answering as a healthy host would; `more` replaces routes. @param {Partial<{ merged: string | null, trunk: unknown, waiting: unknown, ci: unknown }>} [more] */
function healthy(more: Partial<{ merged: string | null; trunk: unknown; waiting: unknown; ci: unknown; }> = {}) {
  return fakeGithub({
    [PULLS]: closedPulls(more.merged === undefined ? iso(NOW - 10 * MINUTE) : more.merged),
    [TRUNK_RUNS]: { workflow_runs: more.trunk ?? [trunkRun({ updated_at: iso(NOW - 10 * MINUTE) })] },
    [CI_RUNS]: { workflow_runs: more.ci ?? [trunkRun({ id: 7, name: "auto-arm" })] },
    [WAITING]: more.waiting ?? [],
  });
}

export /**
 * @param input `completedAt` is the tick record's time, `null` for none
 * @param input.github the github
 * @param input.stateDir the string
 * @param input.unitText the string or Error
 * @param input.fleetStatePath the string
 * @param input.fleetDriftPath the string
 * @param input.completedAt `completedAt` is the tick record's time, `null` for none
 */
function readersFor({ github, stateDir = freshDirectory(), unitText, fleetStatePath = join(stateDir, "fleet.json"), fleetDriftPath = join(stateDir, "fleet-drift-mirror.json"), completedAt = NOW - MINUTE }: { github: any; stateDir?: string; unitText?: string | Error; fleetStatePath?: string; fleetDriftPath?: string; completedAt?: number | null; }) {
  const systemctlCalls: string[][] = /** @type {string[][]} */ ([]);
  const text = unitText ?? systemdShow({ ActiveState: "activating", StateChangeTimestamp: seconds(NOW - 1000), InactiveEnterTimestamp: seconds(NOW - 60_000) });
  const completionPath = join(stateDir, COMPLETION_FILE);
  if (completedAt !== null) writeCompletion(completionPath, { at: completedAt, exit: 0 });
  const readers = createReaders({
    github, repo: REPO, stateDir, fleetStatePath, fleetDriftPath, completionPath, unit: "example-work-tick.service",
    systemctl: async (argv) => { systemctlCalls.push(argv); if (text instanceof Error) throw text; return text; },
  });
  if (!existsSync(fleetStatePath)) {
    writeFileSync(fleetStatePath, "{}\n");
    utimesSync(fleetStatePath, NOW / 1000, NOW / 1000);
  }
  // A mirror of a quiet record, so a test about another reader does not see this one fail to ask.
  if (!existsSync(fleetDriftPath)) writeFileSync(fleetDriftPath, JSON.stringify(mirrorOf([])));
  return { readers, stateDir, systemctlCalls };
}

export /** `fleet-watch`'s mirror of control's hourly record: `{ readAt, record }`. `differences` is a list of [box, field, has, wants]. */
function mirrorOf(differences: [string, string, string | null, string][], record: Record<string, unknown> = {}, readAt: number = NOW - 5 * MINUTE) {
  return { readAt, record: { checkedAt: iso(NOW - 10 * MINUTE), firstSeenAt: differences.length === 0 ? null : iso(NOW - 3 * 60 * MINUTE), expected: { Windows: "26300.9711" }, unreadable: null,
    reachable: 14, total: 15, unreachable: ["a11y-worker-6"], freeze: null, carryLost: [],
    differences: differences.map(([box, field, has, wants]) => ({ box, field, has, wants, carried: false })), ...record } };
}

export async function assertRedMainMessages({ redSince, minutes, trunk, expected }: { redSince: number; minutes: number; trunk: unknown[]; expected: number; }) {
  let now = redSince + minutes * MINUTE;
  const { readers } = readersFor({ github: healthy({ trunk }) });
  const provider = createFakeProvider();
  const ledger = createLedger({ path: join(freshDirectory(), "ledger.jsonl"), now: () => now });
  const base = { github: {}, provider, ledger, now: () => now, repo: REPO, readers, summary: { at: "08:00", timezone: "Europe/London" }, sources: HOST_SOURCES };
  await runWatch(base);
  const trunkMessages = provider.sent.filter((message) => /main is red/.test(message.text));
  assert.equal(trunkMessages.length, expected, `${minutes} minutes, ${trunk.length} run(s)`);
  if (expected === 0) return;
  now += MINUTE;
  await runWatch(base);
  assert.equal(provider.sent.filter((message) => /main is red/.test(message.text)).length, 1, "a second pass sends nothing more");
}

export /** What `issues?labels=incident&state=open` answers: the REST listing WITH bodies, which returns pull requests too. */
const fixRowIssue = (/** @type {number} */ number: number, /** @type {string | null} */ key: string | null, /** @type {Record<string, unknown>} */ more: Record<string, unknown> = {}) =>
  ({ number, labels: [{ name: "incident" }], body: key === null ? "no marker here" : `## What\n\nIncident: ${key}\n\nmore`, comments: 0, ...more });

export const commentOf = (/** @type {string} */ login: string, /** @type {string} */ at: string, /** @type {string} */ body: string) => ({ user: { login }, created_at: at, body });

export const KEY = "incident:trunk-red";
