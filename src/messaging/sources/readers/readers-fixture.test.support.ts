import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach } from "node:test";

import { COMPLETION_FILE, writeCompletion } from "../../../lib/state-files/tick-completion.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { githubOverWorld } from "../../github-over-world.test.support.ts";
import type { RestDocuments } from "../../github-over-world.test.support.types.ts";
import { createLedger } from "../../ledger/ledger.ts";
import { createFakeProvider } from "../../providers/fake-provider.ts";
import { runWatch } from "../../watch/pass.ts";
import { HOST_SOURCES } from "../../watch/sources.ts";
import { observeIncidents } from "../incidents.ts";
import { createReaders } from "../readers.ts";
import { unreadGithub } from "../requests-fixture.ts";
import type { FleetFilePaths, HealthyAnswers, LedgerLineInput, NextNumber, ReadersForOptions } from "./readers-fixture.test.support.types.ts";

/**
 * A failing call must throw, since the source turns that throw into `cannot-ask`.
 */
export const REPO = "example/project";
export const MINUTE = 60_000;
export const NOW = Date.parse("2026-10-02T12:00:00Z");
export const iso = (ms: number) => new Date(ms).toISOString();

export const scratch = mkdtempSync(join(tmpdir(), "messaging-readers-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => forgetActivation());
/** Counts up from one, for the name of each fresh folder. */
function countingFromOne(): NextNumber {
  let count = 0;
  return () => { count += 1; return count; };
}
const nextDirectoryNumber = countingFromOne();
export const freshDirectory = () => mkdtempSync(join(scratch, `d${nextDirectoryNumber()}-`));

/**
 * The `github` the readers read through is the REAL reader of the watch over the fake code host's world (`githubOverWorld`): the documents a case holds are SEEDED by the exact path the reader builds (the paths are the
 * constants below, so a reader that asks for another path is a 404 here), a path seeded with an `Error` is a read GitHub refuses, and `calls` is every path the code host was asked for. How `gh api <path>` is built and
 * parsed is the plugin's (`plugins/github/rows/messaging-rows.test.ts`).
 * @param documents the documents the code host answers with, by path
 */
export const fakeGithub = (documents: RestDocuments = {}) => githubOverWorld(documents);

/** A code host that refuses every read, whatever the path (the world's `failures`). */
export const failingGithub = () => githubOverWorld({}, (world) => world.failures.set("restGetAsync", DOWN));

export const onRepository = (tail: string) => `repos/${REPO}/${tail}`;
export const PULLS = onRepository("pulls?state=closed&base=main&sort=updated&direction=desc&per_page=30");
export const TRUNK_RUNS = onRepository("actions/workflows/trunk.yml/runs?branch=main&per_page=20");
export const CI_RUNS = onRepository("actions/runs?status=completed&per_page=20");
export const WAITING = onRepository("issues?labels=ready&state=open&per_page=100");
export const INCIDENTS = onRepository("issues?labels=incident&state=open&per_page=100");
export const jobsPath = (id: number) => onRepository(`actions/runs/${id}/jobs?per_page=100`);
export const annotationsPath = (job: number) => onRepository(`check-runs/${job}/annotations?per_page=100`);
export const commentsPath = (number: number, page: number) => onRepository(`issues/${number}/comments?per_page=100&page=${page}`);

export const DOWN = new Error("HTTP 502: Bad Gateway");

/**
 * The recordings are trimmed to the fields a reader uses, and every name, number and host in them is invented, so no private address is in this file.
 * @param mergedAt the merge time of each closed pull request, `null` for one closed unmerged
 */
export const closedPulls = (...mergedAt: (string | null)[]) => mergedAt.map((merged_at, index) => ({ number: 900 - index, merged_at, updated_at: merged_at ?? "2026-10-01T00:00:00Z" }));

export const trunkRun = (more: Record<string, unknown>) => ({
  id: 1, name: "trunk", status: "completed", conclusion: "success", head_sha: "0123456789abcdef0123456789abcdef01234567", created_at: iso(NOW - 40 * MINUTE),
  updated_at: iso(NOW - 31 * MINUTE), html_url: "https://github.example/example/project/actions/runs/1", event: "push", ...more,
});

export const systemdShow = (properties: Record<string, string>) => Object.entries(properties).map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
export const seconds = (ms: number) => `@${Math.floor(ms / 1000)}`;

export const waitingRow = (number: number, labels: string[] = ["ready", "lane:any"]) => ({ number, labels: labels.map((name) => ({ name })) });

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
  await runWatch({ milestonesPath: null, failureLogPath: null, github: unreadGithub(), provider: createFakeProvider(), ledger, now: () => NOW, repo: REPO, readers, summary: { at: "08:00", timezone: "Europe/London" }, sources: HOST_SOURCES, log: (line) => { logged.push(line); } });
  return logged;
}

/**
 * Every read answering as a healthy host would; `more` replaces routes.
 * @param more the answers that replace the healthy ones: `merged`, `trunk`, `waiting` or `ci`
 */
export function healthy(more: HealthyAnswers = {}) {
  return fakeGithub({
    [PULLS]: closedPulls(more.merged === undefined ? iso(NOW - 10 * MINUTE) : more.merged),
    [TRUNK_RUNS]: { workflow_runs: more.trunk ?? [trunkRun({ updated_at: iso(NOW - 10 * MINUTE) })] },
    [CI_RUNS]: { workflow_runs: more.ci ?? [trunkRun({ id: 7, name: "auto-arm" })] },
    [WAITING]: more.waiting ?? [],
  });
}

/**
 * @param input the options the readers are built from
 * @param input.github the code host the readers read through
 * @param input.stateDir the folder the readers keep their files in
 * @param input.unitText the text `systemctl show` gives, or the `Error` it throws
 * @param input.fleetStatePath the fleet-watch state file
 * @param input.fleetDriftPath the fleet drift mirror file
 * @param input.completedAt the tick record's time; the record is written at it
 */
export function readersFor({ github, stateDir: stateDirectory = freshDirectory(), unitText, fleetStatePath = join(stateDirectory, "fleet.json"), fleetDriftPath = join(stateDirectory, "fleet-drift-mirror.json"), completedAt = NOW - MINUTE }: ReadersForOptions) {
  const systemctlCalls: string[][] = ([]);
  const text = unitText ?? systemdShow({ ActiveState: "activating", StateChangeTimestamp: seconds(NOW - 1000), InactiveEnterTimestamp: seconds(NOW - 60_000) });
  const completionPath = join(stateDirectory, COMPLETION_FILE);
  writeCompletion(completionPath, { at: completedAt, exit: 0 });
  const readers = createReaders({
    github, repo: REPO, stateDir: stateDirectory, fleetStatePath, fleetDriftPath, completionPath, unit: "example-work-tick.service",
    systemctl: async (argv) => { systemctlCalls.push(argv); if (Error.isError(text)) throw text; return text; },
  });
  ensureFleetFiles({ fleetStatePath, fleetDriftPath });
  return { readers, stateDir: stateDirectory, systemctlCalls };
}

/**
 * The fleet state and drift files, written empty when a test did not write them: the readers read them, so they must exist.
 * @param files the paths of the two files
 * @param files.fleetStatePath the fleet state file
 * @param files.fleetDriftPath the fleet drift mirror file
 */
function ensureFleetFiles({ fleetStatePath, fleetDriftPath }: FleetFilePaths) {
  if (!existsSync(fleetStatePath)) {
    writeFileSync(fleetStatePath, "{}\n");
    utimesSync(fleetStatePath, NOW / 1000, NOW / 1000);
  }
  if (!existsSync(fleetDriftPath)) writeFileSync(fleetDriftPath, JSON.stringify(mirrorOf([])));
}

/**
 * `fleet-watch`'s mirror of control's hourly record: `{ readAt, record }`. `differences` is a list of [box, field, has, wants]. Every field the reading depends on, missing or mistyped: a default (a count of 0, a list of none) would read as a clean fleet and clear an open incident.
 * @param differences the differences from the expected values, each as `[box, field, has, wants]`
 * @param record the fields of the record that replace the defaults
 * @param readAt when the mirror was read
 */
export function mirrorOf(differences: [string, string, string | null, string][], record: Record<string, unknown> = {}, readAt: number = NOW - 5 * MINUTE) {
  return { readAt, record: { checkedAt: iso(NOW - 10 * MINUTE), firstSeenAt: differences.length === 0 ? null : iso(NOW - 3 * 60 * MINUTE), expected: { Windows: "26300.9711" }, unreadable: null,
    reachable: 14, total: 15, unreachable: ["a11y-worker-6"], freeze: null, carryLost: [],
    differences: differences.map(([box, field, has, wants]) => ({ box, field, has, wants, carried: false })), ...record } };
}

/** The event key the ledger lines of a test are written under. */
export const KEY = "incident:trunk-red";

/**
 * A delivery ledger holding the lines, in a directory of its own.
 * @param lines the lines, oldest first
 */
export const ledgerOf = (...lines: Record<string, unknown>[]) => {
  const path = join(freshDirectory(), "ledger.jsonl");
  writeFileSync(path, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  return path;
};

/**
 * One line of the delivery ledger.
 * @param input what the line says
 * @param input.ts when it was written
 * @param input.kind the kind of message
 * @param input.status whether it was sent
 * @param input.key the event it is about
 */
export const line = ({ ts, kind, status = "sent", key = KEY }: LedgerLineInput) => ({ key, kind, status, ts });
