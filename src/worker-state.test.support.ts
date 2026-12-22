/**
 * Split out of `src/worker-state.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: Asked, BOTH, CLAIM_LABEL, DONE_WHEN, MIN, NO_RUN, ON_OPEN, OWN_AT, Order, READ_AT, REASON, RULED_AT, SESSION_460, STANDING, T0, TRACKERS, WRITTEN_EDGE, World, blockedComment, blockedDeclaration, blockedOn, byNumber, claimed, claimedNothing, cleanup, closeFacts, closeWith, countingHost, ctx, decl, declared, dirOf, doneRead, fakeWriter, noGit, noteAt, nudgedAt, opsOf, parse, prOf, readingCtx, reads, readsOf, redeclare, refusalNamed, refusalOf, refusalOfClose, refusingWriter, resolve, resolveClose, resolveOn, row460, rowOf, rowsOf, runMain, scratch, seatComment, stoppedMinutes, tickAt, waitingOn, whyOf, writableHost.
 */
// @ts-check

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimStallTick } from "./work-gate/claim-stall-tick.ts";
import { StallMemory } from "./claim-stall/stall-memory.test.support.ts";
import { claimRecordComment } from "./row-claim.ts";
import { ANSWER_PREFIX, SESSION_PREFIX } from "./project-vocabulary.ts";
import { STOPPED_CLAIMANT_MINUTES, verifiedCloseOrder } from "./idle-claimant.ts";
import { TRACKER } from "./ticket-port/github-adapter.ts";
import type { BlockerWriter, ItemRef } from "./ticket-port/port.ts";
import {
  WORKER_STATE_DIR, applyBlocked, main, parseDeclaration, resolveBlockedRow, resolveDone,
  writeDeclaration, type ClaimContext, type Declaration, type RowComment, type RowFact,
  type RowLook, type DoneWhenReading, type DeclarationReading,
} from "./worker-state.ts";
import { substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import { fakeRow } from "./plugins/fakes/code-host-rows.ts";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "./host-config.ts";

export /** What `blocked` writes goes to the code host, whose fake acts on its own state: the executor handed to `applyBlocked` is never run. */
const NO_RUN = (): string => {
  throw new Error("the fake acts on its own state: no run is made");
};

export /** One operation `applyBlocked` asked of the code host, without the executor it was handed. */
type Asked = { op: string; [field: string]: unknown };

export const opsOf = (asked: Asked[]): string[] => asked.map(({ op }) => op);

export const MIN = 60_000;

export const T0 = Date.parse("2026-10-10T09:00:00Z");

export const stoppedMinutes = STOPPED_CLAIMANT_MINUTES;

export const STANDING = [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }];

export const scratch = (prefix: string): string => mkdtempSync(join(tmpdir(), `worker-state-${prefix}-`));

export const parse = (...words: string[]) => parseDeclaration(words, { session: "worker-9", now: T0 });

export const refusalOf = (...words: string[]): string | undefined => {
  const parsed = parse(...words);
  return "refused" in parsed ? parsed.refused.refused : undefined;
};

export /** Runs the real `main` with stderr captured; the refusals return before the host's state directory is touched. */
async function runMain(argv: string[]): Promise<{ code: number; stderr: string }> {
  const real = process.stderr.write.bind(process.stderr);
  let stderr = "";
  (process.stderr as { write: unknown }).write = (chunk: string | Uint8Array) => { stderr += String(chunk); return true; };
  try {
    return { code: await main(argv, {}, T0), stderr };
  } finally {
    (process.stderr as { write: unknown }).write = real;
  }
}

export const ctx = (over: Partial<ClaimContext> = {}): ClaimContext => ({ row: 460, claimedAt: T0 - 60 * MIN, turnStartedAt: null, ownPrs: [], mergedPr: null, answersOwed: [], ...over });

export const decl = (over: Partial<Declaration>): Declaration => ({ session: "worker-9", state: "waiting-ci", at: T0 - 5 * MIN, pr: { number: 9001 }, ...over });

export const noGit = { git: () => ({ status: 0, out: "" }), exists: () => false, mtime: () => null };

export const claimed = (row: number, session: string) => ({ number: row, comments: [{
  body: claimRecordComment({ session, branch: `agent/x-${row}`, worktree: `../wt-${row}` }),
  createdAt: new Date(T0 - 20 * MIN).toISOString(), author: { login: "a11ign-ai-workers" } }] });

export const rowOf = (number: number, session: string, labels: string[] = []) => ({ number, title: `row ${number}`, body: "", blockedBy: { nodes: [] },
  labels: ["in-progress", `session:${session}`, ...labels].map((name) => ({ name })) });

export const prOf = (row: number, { pending = false } = {}) => ({ number: 9000 + row, headRefName: `agent/x-${row}`, reviewDecision: "REVIEW_REQUIRED", labels: [],
  statusCheckRollup: [pending
    ? { name: "gate", status: "IN_PROGRESS", startedAt: "2026-10-10T08:50:00Z", completedAt: "0001-01-01T00:00:00Z" }
    : { name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-10T08:50:00Z", completedAt: "2026-10-10T08:55:00Z" }] });

export type Order = { session: string; cause: string; causeKey: string; prompt: string; release?: { why: string } };

export type World = { row?: ReturnType<typeof rowOf>; prs?: object[]; merged?: object[] | null; status?: string; stateDir: string; ledger?: string; log?: string[] };

export /** The minutes, one per tick a minute apart from 0 to `until`, at which this world nudges. */
function nudgedAt(world: World, until = 60): number[] {
  const memory = new StallMemory();
  const at: number[] = [];
  for (let m = 0; m <= until; m++) if (tickAt(m, world, memory).length > 0) at.push(m);
  return at;
}

export /** One tick at `minutes` after T0, with the nudge memory surviving between calls as the state file does; releases are filtered out, a release is not a nudge. */
function tickAt(minutes: number, world: World, memory: StallMemory): Order[] {
  const orders = claimStallTick({ rows: [world.row ?? rowOf(460, "worker-9")], claimedComments: [claimed(460, "worker-9")], openPrs: world.prs ?? [], mergedPrs: world.merged ?? null,
    io: noGit, repo: "/repo", now: T0 + minutes * MIN, restartAt: null, agents: [...STANDING, { label: "worker-9", status: world.status ?? "idle" }], stateDir: world.stateDir,
    ledger: () => world.ledger ?? "", log: (line: string) => world.log?.push(line),
    read: () => memory.read(), write: (_path: string, state: object) => memory.write(state),
  } as never) as unknown as Order[];
  return orders.filter((o) => o.release === undefined);
}

export const cleanup: string[] = [];

export const dirOf = (declaration: Omit<Declaration, "session" | "at"> | null, minutesBefore = 5): string => {
  const dir = declaration === null ? scratch("none") : declared(declaration, minutesBefore);
  cleanup.push(dir);
  return dir;
};

export /** A state directory in which `worker-9` declared `declaration` `minutesBefore` T0. The claim is 20 minutes old, so 5 is fresh and 30 predates the claim. */
function declared(declaration: Omit<Declaration, "session" | "at">, minutesBefore = 5): string {
  const dir = scratch("declared");
  writeDeclaration(`${dir}/${WORKER_STATE_DIR}`, { session: "worker-9", at: T0 - minutesBefore * MIN, ...declaration });
  return dir;
}

export const SESSION_460 = "worker-agent-org-460";

export const REASON = "the spelling is ambiguous";

export const OWN_AT = "2026-10-15T15:31:15Z";

export const RULED_AT = "2026-10-15T15:37:10Z";

export const row460 = (...more: string[]): string => `https://github.com/a11ign/agent-org/issues/460${more.join("")}`;

export /** The worker's own `BLOCKED` comment, as `applyLabel` posts it: the header names the session and the reason, then the owed seat. */
const blockedComment = (session: string, reason: string, createdAt: string, id: number): RowComment => ({
  id: `IC_${id}`, url: row460(`#issuecomment-${id}`), createdAt,
  body: `BLOCKED (\`${session}\`, declared with \`worker:state\`): ${reason}\n\nOwed by \`product-manager\`; the row carries \`${ANSWER_PREFIX}product-manager\`.`,
});

export /** A comment a seat posted, as `plugins/github/wrapper/gh` writes it: the author's text, then the `decided-by` line naming the seat (the last one is the seat's). */
const seatComment = (seat: string, createdAt: string, id: number, text = "Ruled: wait for the spelling."): RowComment => ({
  id: `IC_${id}`, url: row460(`#issuecomment-${id}`), createdAt, body: `${text}\n\n<!-- decided-by: ${seat} run: 4f2a -->`,
});

export /** A second `blocked` declaration by `SESSION_460` for `reason`, read against the row's `comments` the way `main` reads them: what it asked the code host to write, and what it printed. */
function redeclare(reason: string, comments: RowComment[]): { written: string[]; lines: string[] } {
  const { asked } = writableHost("a11ign/agent-org");
  const parsed = parseDeclaration(["blocked", "460", ...reason.split(" ")], { session: SESSION_460, now: T0 });
  assert.ok("declaration" in parsed, JSON.stringify(parsed));
  const resolved = resolveBlockedRow(parsed.declaration, { trackers: TRACKERS, look: byNumber({ "a11ign/agent-org#460": { state: "OPEN", labels: [], comments } }), sessionLabel: `${SESSION_PREFIX}${SESSION_460}` });
  assert.ok("declaration" in resolved, JSON.stringify(resolved));
  const { lines } = applyBlocked(resolved.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: fakeWriter([]), comments: resolved.comments });
  return { written: opsOf(asked), lines };
}

export /**
 * The fake code host, installed, whose own repository is `repo` and which holds the open rows `rows` (number to the labels it carries), and the writes `blocked` asks of it, in order. `asked` records an
 * operation when it is CALLED, so a write the code host refused is recorded too.
 */
function writableHost(repo: string, rows: Record<number, string[]> = { 12: [], 460: [] }) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = repo;
  for (const [number, labels] of Object.entries(rows)) world.rows.set(Number(number), fakeRow(world, Number(number), { labels }));
  const asked: Asked[] = [];
  const operations = host.rows as unknown as Record<string, (request: { run?: unknown }) => unknown>;
  for (const op of ["ensureTriageLabel", "addLabelToRowIn", "commentOnIssue"]) {
    const real = operations[op];
    operations[op] = ({ run: _run, ...request }) => { asked.push({ op, ...request }); return real({ ...request, run: NO_RUN }); };
  }
  substituteCodeHost(host);
  return { world, asked };
}

export /** The declaration a `blocked` with {@link REASON} makes, for `rulingOn` read on its own. */
function blockedDeclaration(): Declaration {
  const parsed = parseDeclaration(["blocked", "460", ...REASON.split(" ")], { session: SESSION_460, now: T0 });
  assert.ok("declaration" in parsed, JSON.stringify(parsed));
  return parsed.declaration;
}

export // --- 5. WHICH TRACKER'S ROW (a11ign/a11ign#460 was labelled by this command's first version)
//
// The command took the HOME tracker's repository for every number. A worker on `a11ign/agent-org#460` declared `blocked 460`, and the label and
// the comment went to `a11ign/a11ign#460`, a row closed a month before, whose reader was woken for nothing. The tests below run it against two
// declared trackers that both have a row 460, with `gh` as a fixture, never a live tracker.
const TRACKERS = [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }];

export const CLAIM_LABEL = `${SESSION_PREFIX}worker-agent-org-460`;

export const rowsOf = (table: Record<string, RowFact>): RowLook => (repo) => table[repo] ?? null;

export const BOTH: Record<string, RowFact> = {
  "a11ign/a11ign": { state: "CLOSED", labels: [] },
  "a11ign/agent-org": { state: "OPEN", labels: [CLAIM_LABEL, "in-progress"] },
};

export const blockedOn = (ref: string) => {
  const parsed = parseDeclaration(["blocked", ref, "which", "tracker?"], { session: "worker-agent-org-460", now: T0 });
  assert.ok("declaration" in parsed, JSON.stringify(parsed));
  return parsed.declaration;
};

export const resolve = (ref: string, table: Record<string, RowFact>) => resolveBlockedRow(blockedOn(ref), { trackers: TRACKERS, look: rowsOf(table), sessionLabel: CLAIM_LABEL });

export const refusalNamed = (result: ReturnType<typeof resolve>): { refused: string; why: string } | null => ("refused" in result ? result.refused : null);

export const refusalOfClose = (result: ReturnType<typeof resolveDone>): { refused: string; why: string } | null => ("refused" in result ? result.refused : null);

export /** A row fixture by repository AND number, for the `--on` cases, where the two rows can be in one repository. */
const byNumber = (table: Record<string, RowFact>): RowLook => (repo, number) => table[`${repo}#${number}`] ?? null;

export const ON_OPEN: Record<string, RowFact> = {
  "a11ign/agent-org#12": { state: "OPEN", labels: [] },
  "a11ign/agent-org#7": { state: "OPEN", labels: [] },
};

export const waitingOn = (row: string, on: string): Declaration => {
  const parsed = parseDeclaration(["blocked", row, "waiting", "on", "the", "decision"], { session: "worker-agent-org-12", now: T0, on });
  assert.ok("declaration" in parsed, JSON.stringify(parsed));
  return parsed.declaration;
};

export const resolveOn = (row: string, on: string, table: Record<string, RowFact>) =>
  resolveBlockedRow(waitingOn(row, on), { trackers: TRACKERS, look: byNumber(table), sessionLabel: `${SESSION_PREFIX}worker-agent-org-12` });

export /** A port writer fixture: each edge it is asked for is recorded in `edges`. The real writer is `githubTicketAdapter`, tested in `ticket-port.test.ts`. */
const fakeWriter = (edges: { ref: ItemRef; blocker: ItemRef }[]): BlockerWriter => ({
  addBlocker(ref, blocker) {
    edges.push({ ref, blocker });
  },
});

export /** A port writer fixture that records each edge it is asked for in `attempts`, then throws as GitHub refusing the write does. */
const refusingWriter = (attempts: { ref: ItemRef; blocker: ItemRef }[]): BlockerWriter => ({
  addBlocker(ref, blocker) {
    attempts.push({ ref, blocker });
    throw Object.assign(new Error("HTTP 422"), { stderr: "HTTP 422: Validation Failed\n" });
  },
});

export /** The edge `blocked 12 --on 7` names in `a11ign/agent-org`, which is what the port is asked to write. */
const WRITTEN_EDGE = { ref: { tracker: TRACKER, scope: "a11ign/agent-org", id: 12 }, blocker: { tracker: TRACKER, scope: "a11ign/agent-org", id: 7 } };

export const DONE_WHEN = ["the gate reads the reading", "the close comment names each item"];

export const READ_AT = (item: number) => ({ item, comment: `https://github.com/a11ign/agent-org/issues/1536#issuecomment-${item}` });

export const readingCtx = (over: Partial<ClaimContext> = {}): ClaimContext => ctx({ nothing: true, doneWhen: DONE_WHEN, ...over });

export const doneRead = (met?: DoneWhenReading[]): Declaration => decl({ state: "done", pr: undefined, ...(met === undefined ? {} : { row: 460, met }) });

export const whyOf = (reading: DeclarationReading): string => ("why" in reading ? reading.why : "");

export // The row a `done --met` closes, as `gh issue view` reads it: one tracker, held by `worker-agent-org-1536` under `Claimed-nothing:`.
const claimedNothing = (at = T0 - 60 * MIN): RowComment => ({ id: "IC_0", url: "u0", body: claimRecordComment({ session: "worker-agent-org-1536", nothing: "no pull request: the reading closes it" }), createdAt: new Date(at).toISOString() });

export const readsOf = (comments: RowComment[], body = "") => byNumber({ "a11ign/a11ign#1536": { state: "OPEN", labels: [CLAIM_LABEL], body, comments } });

export const reads = [{ id: "IC_1", url: "u1", body: "VERIFIED: the gate reads it", createdAt: new Date(T0 - 20 * MIN).toISOString() }, { id: "IC_2", url: "u2", body: "VERIFIED: the close names it", createdAt: new Date(T0 - 19 * MIN).toISOString() }];

export const closeWith = (met: string) => parseDeclaration(["done", "1536"], { session: "worker-agent-org-1536", now: T0, met });

export const resolveClose = (met: string, comments: RowComment[]) => {
  const parsed = closeWith(met);
  assert.ok("declaration" in parsed);
  return resolveDone(parsed.declaration, { trackers: TRACKERS, look: readsOf(comments), sessionLabel: CLAIM_LABEL, doneWhenOf: () => DONE_WHEN });
};

export const noteAt = (minutesBefore: number, body = "VERIFIED: both items hold", login = "claimant-account") => ({ url: `note-${minutesBefore}`, body, createdAt: new Date(T0 - minutesBefore * MIN).toISOString(), author: { login } });

export const closeFacts = (over: Partial<Parameters<typeof verifiedCloseOrder>[0]> = {}) => ({ row: 1536, labels: ["in-progress"], claimant: "worker-agent-org-1536", claim: { at: T0 - 60 * MIN, author: "claimant-account" }, comments: [noteAt(16)], idleSince: T0 - 30 * MIN, ...over });

export /** A code host whose `rows` are read through a counter, and which has none: asking for them is the thing counted. Installed; the state directory is a shadow copy the test makes, so nothing real is written. */
function countingHost(): { loads: () => number; dir: string; restore: () => void } {
  const dir = scratch("lazy-host");
  writeFileSync(join(dir, SHADOW_COPY_MARKER), "");
  const prior = process.env[SHADOW_STATE_DIR_ENV];
  process.env[SHADOW_STATE_DIR_ENV] = dir;
  const host = createFakeCodeHost();
  let loads = 0;
  const countRowsAsked = (): undefined => { loads += 1; return undefined; };
  Object.defineProperty(host, "rows", { get: countRowsAsked });
  substituteCodeHost(host);
  return { loads: () => loads, dir, restore: () => { if (prior === undefined) delete process.env[SHADOW_STATE_DIR_ENV]; else process.env[SHADOW_STATE_DIR_ENV] = prior; rmSync(dir, { recursive: true, force: true }); } };
}
