/**
 * Split out of `src/packaging/org-retro.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: ATOMAUT_SRC, CEO_ROLE, HAND_FIXES_ONE, HAND_FIXES_REFUSED, HOLD, HOUR_MS, HUMAN_CHANGE, IDLE_OFFER, JOURNAL, LATER_SAME_DATE, LEDGER, MERGED, NEXT_DATE, NOW, OFFER_NOW, OPEN_PRS, SELF, SINCE, SKIP_FIXTURE, TURNS, TWO_TRACKERS, WINDOW, WRITE_CALL, YESTERDAY, at, check, claimedRow, codeHostOf, fixtureRead, holdsOwnRed, idleReading, labelled, ledgerLine, readButNeverWritten, readingsText, reportWith, retrospectiveTickWith, row, section, sourceFiles, stateFilesRead, tick.
 */
// @ts-check

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildReport, parseReadings } from "../org-retro/journal-stats-and-verdicts.ts";
import { retrospectiveTick } from "../org-retro.ts";
import { readIdleClaimedHours } from "../org-retro/retro-window-and-journal-patterns.ts";
import { readLedger as readHandFixLedger } from "../hand-fix-ledger.ts";
import { HOME_CHECKOUT } from "../project-config.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { holdRepository, withRepositoryReads } from "../plugins/fakes/code-host-health.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import { trackedTopLevelDirs } from "../region-paths.ts";
import { blankComments } from "../lib/blank-comments.ts";

export const HOUR_MS = 3_600_000;

export const NOW = Date.parse("2026-10-02T00:00:00Z");

export const SINCE = NOW - 24 * HOUR_MS; // 2026-10-01T00:00:00Z

export const WINDOW = { since: SINCE, until: NOW };

export const at = (iso: string) => Date.parse(iso);

export /** One merged change a human account authored, inside the ledger's 14-day window ending at NOW: the ledger's own reading of it is a count of 1. */
const HUMAN_CHANGE = { key: "pr:2883", number: 2883, title: "a hand fix", at: "2026-09-30T12:00:00Z", author: "DanBeckDev", actors: ["DanBeckDev"], body: "" };

export const HAND_FIXES_ONE = readHandFixLedger({ read: () => [HUMAN_CHANGE], now: new Date(NOW) });

export const HAND_FIXES_REFUSED = readHandFixLedger({ read: () => { throw new Error("gh: HTTP 403"); }, now: new Date(NOW) });

export const row = (when: string, unit: string, message: string) => `${when} agents ${unit}[1]: ${message}`;

export const tick = (when: string, lines: string[]) =>
  [row(when, "systemd", "Starting a11ign-work-tick.service - a11ign: ask work-gate whether there is work..."), ...lines.map((line) => row(when, "node", line))].join("\n");

export const IDLE_OFFER = (rowNo: number) => `UNDELIVERED engineers/ready-row-unclaimed/${rowNo}: no engineer is idle and allowed to claim (worker-2879=has held #2879)`;

export /** Hand-checked: five ticks in the window, one before it. Ticks 2, 3 and 5 carry an idle offer (tick 3 carries TWO, which still count once). */
const JOURNAL = [
  tick("2026-09-30T23:58:00+00:00", [IDLE_OFFER(2824)]), // BEFORE the window: never counted
  tick("2026-10-01T10:00:00+00:00", ["WOKE worker-1 <- engineers/ready-row-unclaimed/1 (STARTED sonnet/high)"]),
  tick("2026-10-01T10:02:00+00:00", [IDLE_OFFER(2824), "RELEASED #1 (worker-1, merged): worktree KEPT at /home/agent/repos/wt-1"]),
  tick("2026-10-01T10:04:00+00:00", [IDLE_OFFER(2824), IDLE_OFFER(2940), "RELEASED #2 (worker-2, gone): worktree KEPT at /x", "UNDELIVERED engineers/pr-checks-failing/9: nowhere"]),
  tick("2026-10-01T10:06:00+00:00", ["SHELVED row #2937: blocked by #2936 -- declared on the row"]),
  tick("2026-10-01T10:08:00+00:00", [IDLE_OFFER(2824), "RELEASED #3 (worker-3, blocked): nothing kept", "RELEASED #4 (worker-4, gone): worktree KEPT at /y"]),
].join("\n");

export /** #1650: these subtests read a11ign's own ci.yml or ceo.md (docs/project-tree-dependency.md, row 1650). The fixture's ci.yml has no `deliberateRefusals` job, and its ceo.md has no "The daily retrospective" section, so the section and the bounds are absent there. */
const SKIP_FIXTURE = trackedTopLevelDirs().includes("packages") ? false
  : "the fixture's ci.yml has no deliberateRefusals job and its ceo.md has no \"The daily retrospective\" section: these subtests read a11ign's own text, which only the a11ign checkout carries";

export const ledgerLine = (iso: string, ...fields: string[]) => `${[at(iso), ...fields].join("\t")}\n`;

export const LEDGER = [
  ledgerLine("2026-09-30T20:00:00Z", "ceo/org-stalled/40"), // outside the window
  ledgerLine("2026-10-01T09:00:00Z", "ceo/org-stalled/12"),
  ledgerLine("2026-10-01T15:00:00Z", "ceo/org-stalled/9", "ceo"),
  ledgerLine("2026-10-01T15:30:00Z", "RESET", "ceo/org-stalled/9"), // a marker is not a delivery
  ledgerLine("2026-10-01T11:00:00Z", "worker-5/claim-stalled/5", "worker-5"),
  ledgerLine("2026-10-01T12:00:00Z", "ceo/org-health/merge-gap:2026-10-01T10"),
  ledgerLine("2026-10-01T14:00:00Z", "ceo/org-health/merge-gap:2026-10-01T10"),
  ledgerLine("2026-10-01T16:00:00Z", "ceo/org-health/red-age:2026-10-01T15"),
  ledgerLine("2026-10-01T17:00:00Z", "engineers/ready-row-unclaimed/2938", "worker-2938"),
].join("");

export const MERGED = [
  { number: 1, createdAt: "2026-10-01T10:00:00Z", mergedAt: "2026-10-01T10:30:00Z" }, // 30 min
  { number: 2, createdAt: "2026-10-01T11:00:00Z", mergedAt: "2026-10-01T12:00:00Z" }, // 60 min
  { number: 3, createdAt: "2026-10-01T12:00:00Z", mergedAt: "2026-10-01T12:10:00Z" }, // 10 min
  { number: 4, createdAt: "2026-09-30T22:00:00Z", mergedAt: "2026-09-30T23:00:00Z" }, // outside the window
];

export const check = (name: string, conclusion: string, completedAt: string) => ({ name, conclusion, completedAt });

export const OPEN_PRS = [
  { number: 10, statusCheckRollup: [check("ci", "FAILURE", "2026-10-01T22:00:00Z"), check("lint", "FAILURE", "2026-10-01T23:00:00Z")] }, // red since 22:00: 120 min
  { number: 11, statusCheckRollup: [check("ci", "FAILURE", "2026-10-01T21:00:00Z"), check("ci", "SUCCESS", "2026-10-01T21:30:00Z")] }, // re-run passed: not red
  { number: 12, statusCheckRollup: [check("ci", "FAILURE", "2026-10-01T23:30:00Z")] }, // 30 min
  { number: 13, statusCheckRollup: [{ name: "ci", conclusion: "", completedAt: "" }] }, // still running
];

export const labelled = (labels: string[], checks: ReturnType<typeof check>[]) => ({ number: 2883, labels: labels.map((name) => ({ name })), statusCheckRollup: checks });

export const HOLD = "hold:product-manager";

export const holdsOwnRed = [check("deliberateRefusals", "FAILURE", "2026-10-01T18:27:00Z"), check("gate", "FAILURE", "2026-10-01T18:30:00Z"), check("ts / run", "SUCCESS", "2026-10-01T18:20:00Z")];

export const ATOMAUT_SRC = new URL("../", import.meta.url);

export /** The scan's own subject: it reads files and is not the writer it looks for. Excluded in CODE, here, and not by an entry in a list it also matches. */
const SELF = "org-retro.ts";

export const WRITE_CALL = /\b(writeFileSync|appendFileSync|renameSync)\(/;

export /** Every `${stateDir}/<name>` (or `${dir}/<name>`) a source reads. */
function stateFilesRead(source: string): string[] {
  return [...new Set([...blankComments(source).matchAll(/\$\{\w+\}\/([a-z][\w.-]*)/g)].map((m) => m[1]))];
}

export function sourceFiles(dir: URL): { name: string; text: string }[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.(mjs|ts)$/.test(e.name) && !e.name.includes(".test.") && e.name !== SELF)
    .map((e) => ({ name: e.name, text: readFileSync(join(e.parentPath, e.name), "utf8") }));
}

export /** The names with no writer: no other source file names the file in code AND calls a write function. Comments are blanked, so a name that survives only in a header is no writer. */
function readButNeverWritten(names: string[], writers: { text: string }[]): string[] {
  return names.filter((name) => !writers.some((w) => blankComments(w.text).includes(name) && WRITE_CALL.test(blankComments(w.text))));
}

export const TURNS = [
  { at: at("2026-10-01T10:00:00Z"), fresh: 100, cacheRead: 900, cacheWrite: 0, output: 50, thinking: 0 }, // 1,050
  { at: at("2026-10-01T11:00:00Z"), fresh: 10, cacheRead: 0, cacheWrite: 20, output: 5, thinking: 15 }, // 50
  { at: at("2026-09-30T11:00:00Z"), fresh: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, thinking: 0 }, // outside
];

export const OFFER_NOW = at("2026-10-02T01:00:00Z");

export const LATER_SAME_DATE = at("2026-10-02T17:30:00Z");

export const NEXT_DATE = at("2026-10-03T00:05:00Z");

export const fixtureRead = () => ({ merged: [], openPrs: [], journal: "", ledger: "", turns: [], handFixes: HAND_FIXES_ONE, readings: parseReadings("") });

export function retrospectiveTickWith(now: number, ledger: string) {
  return retrospectiveTick({ now, stateDir: "/nonexistent", read: fixtureRead, log: () => undefined, readLedger: () => ledger, readUntiered: () => null });
}

export /** A section of a markdown file: its heading line to the next `## ` heading. Null when absent -- the positive control below is what makes that visible. */
function section(markdown: string, heading: string): string | null {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`## ${heading}`));
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

export const CEO_ROLE = readFileSync(join(HOME_CHECKOUT, ".agent-org/roles/ceo.md"), "utf8");

export /** The hand-checked yesterday: `ceo`'s 2026-10-02 retrospective numbers (#928), every one a literal. */
const YESTERDAY = { date: "2026-10-01", numbers: { prsMerged: 46, medianOpenToMergeMinutes: 37, idleMinutes: 470, orgStalledWakes: 1, claimStalledWakes: 4, claimStallVoidings: 4,
  orgHealthOffers: 0, redPrs: 1, tokensPerMergedPr: 10_393_972, handFixes: 0 } };

export const readingsText = (...entries: object[]) => entries.map((e) => JSON.stringify(e)).join("\n") + "\n";

export /** `n` ticks that each offered a Ready row nobody could take, so idle minutes are `2 * n` (the literal tick length), and `merged` PRs merged inside the window. */
function reportWith({ idleTicks, merged, readings }: { idleTicks: number; merged: number; readings: ReturnType<typeof parseReadings> | undefined }) {
  const journal = Array.from({ length: idleTicks }, (_, i) => tick(`${new Date(SINCE + (i + 1) * 60_000).toISOString().slice(0, 19)}+00:00`, [IDLE_OFFER(2824)])).join("\n");
  const prs = Array.from({ length: merged }, (_, i) => ({ number: i + 1, createdAt: "2026-10-01T10:00:00Z", mergedAt: "2026-10-01T10:30:00Z" }));
  return buildReport({ merged: prs, openPrs: [], journal, ledger: "", turns: [], handFixes: HAND_FIXES_ONE, readings }, NOW);
}

export /** A project with TWO trackers and one code repository, and the fake code host over it: six of the holders sit on the second tracker, so a read of the home tracker alone reads 60. */
const TWO_TRACKERS = { tracker: [{ key: "a11ign", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }], code: [{ key: "a11ign", repo: "a11ign/a11ign" }] } as never;

export const claimedRow = (number: number, session: string, claimedAt: number) => ({ number, labels: [{ name: "claimed" }, { name: `session:${session}` }],
  comments: Number.isNaN(claimedAt) ? [] : [{ body: "<!-- row-claim: claim record -->\nClaim record -- claimed by", createdAt: new Date(claimedAt).toISOString() }] });

export function idleReading({ holders, prs = [], declare = {}, ledger = "" }: { holders: { tracker: number; row: number; session: string; claimedAt: number }[];
  prs?: { session: string }[]; declare?: Record<string, number>; ledger?: string; }) {
  const stateDir = tmpDir("org-retro-idle-");
  mkdirSync(join(stateDir, "worker-state"));
  for (const [session, declaredAt] of Object.entries(declare)) {
    writeFileSync(join(stateDir, "worker-state", `${session}.json`), JSON.stringify({ session, state: "waiting-ci", at: declaredAt, pr: { number: 1 } }));
  }
  writeFileSync(join(stateDir, "wake-ledger"), ledger);
  codeHostOf({ holders, prs });
  return readIdleClaimedHours({ now: NOW, stateDir, declaration: TWO_TRACKERS });
}

export /**
 * The fake code host over the two trackers (A11-160, step 8): each holder is an open row of its tracker carrying the claim label and its `session:` label, with the claim record among its comments (an undated claim has none);
 * the project's code repository (the first tracker's) holds the open pull requests, each labelled with its holder's session, and no merged one.
 */
function codeHostOf({ holders, prs }: { holders: { tracker: number; row: number; session: string; claimedAt: number }[]; prs: { session: string }[] }) {
  const host = withRepositoryReads(createFakeCodeHost());
  const repos = ["a11ign/a11ign", "a11ign/agent-org"];
  repos.forEach((repo, tracker) => holdRepository(host.rowsWorld, repo, {
    rows: holders.filter((h) => h.tracker === tracker).map((h) => fakeRow(host.rowsWorld, h.row, { labels: ["in-progress", `session:${h.session}`],
      comments: claimedRow(h.row, h.session, h.claimedAt).comments.map((c, id) => ({ id: id + 1, ...c })) })),
    pulls: tracker === 0 ? prs.map((p, i) => ({ number: i + 1, body: "", headRefName: `b${i}`, labels: [`session:${p.session}`], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-01T00:00:00Z", comments: [] })) : [],
  }));
  substituteCodeHost(host);
  return host;
}
