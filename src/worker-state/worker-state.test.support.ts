/** Shared fixtures of the worker-state tests: the declarations, rows, clocks and hosts the test files build on. */

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimRecordComment } from "../row-claim-program.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { WORKER_STATE_DIR, main, parseDeclaration, resolveBlockedRow, resolveDone, writeDeclaration } from "../agents/worker-state.ts";
import type { ClaimContext, Declaration, RowFact, RowLook } from "../agents/worker-state.ts";
import { substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import type { EdgeAttempt } from "./index.types.ts";
import type { Asked, HostOperation, RecordedRequest, RefusalNamed, RunResult, StderrStream, TextSink } from "./worker-state.types.ts";
import type { BlockerWriter } from "../ticket-port/port.types.ts";

/** What `blocked` writes goes to the code host, whose fake acts on its own state: the executor handed to `applyBlocked` is never run. */
export const NO_RUN = (): string => {
  throw new Error("the fake acts on its own state: no run is made");
};

export const opsOf = (asked: Asked[]): string[] => asked.map(({ op }) => op);

export const MIN = 60_000;

export const T0 = Date.parse("2026-10-10T09:00:00Z");

export const STANDING = [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }];

export const scratch = (prefix: string): string => mkdtempSync(join(tmpdir(), `worker-state-${prefix}-`));

export const parse = (...words: string[]) => parseDeclaration(words, { session: "worker-9", now: T0 });

/**
 * Runs the real `main` with stderr captured; the refusals return before the host's state directory is touched.
 * @param argv the command line `main` is given, as the command receives it
 */
export async function runMain(argv: string[]): Promise<RunResult> {
  let stderr = "";
  const real = redirectStderr((text) => {
    stderr += text;
  });
  try {
    return { code: await main(argv, {}, T0), stderr };
  } finally {
    restoreStderr(real);
  }
}

/**
 * Replaces the stderr stream's `write` with one that hands each chunk to `append`.
 * @param append receives each chunk written to stderr, as text
 */
export function redirectStderr(append: TextSink): unknown {
  const real = process.stderr.write.bind(process.stderr);
  (process.stderr as StderrStream).write = (chunk: string | Uint8Array) => {
    append(String(chunk));
    return true;
  };
  return real;
}

/**
 * Puts back the stderr stream's `write` that {@link redirectStderr} replaced.
 * @param real the `write` that was in place before the capture
 */
export function restoreStderr(real: unknown): void {
  (process.stderr as StderrStream).write = real;
}

export const claimContextOf = (over: Partial<ClaimContext> = {}): ClaimContext => ({ row: 460, claimedAt: T0 - 60 * MIN, turnStartedAt: null, ownPrs: [], mergedPr: null, answersOwed: [], ...over });

export const declarationOf = (over: Partial<Declaration>): Declaration => ({ session: "worker-9", state: "waiting-ci", at: T0 - 5 * MIN, pr: { number: 9001 }, ...over });

export const claimed = (row: number, session: string) => ({ number: row, comments: [{
  body: claimRecordComment({ session, branch: `agent/x-${row}`, worktree: `../wt-${row}` }),
  createdAt: new Date(T0 - 20 * MIN).toISOString(), author: { login: "a11ign-ai-workers" } }] });

/**
 * A state directory in which `worker-9` declared `declaration` `minutesBefore` T0. The claim is 20 minutes old, so 5 is fresh and 30 predates the claim.
 * @param declaration the declaration's state and its fields, without the session and the time
 * @param minutesBefore how many minutes before T0 the declaration was made
 */
export function declared(declaration: Omit<Declaration, "session" | "at">, minutesBefore = 5): string {
  const directory = scratch("declared");
  writeDeclaration(`${directory}/${WORKER_STATE_DIR}`, { session: "worker-9", at: T0 - minutesBefore * MIN, ...declaration });
  return directory;
}

/** The rows a fake code host holds when none are named: two open rows, with no labels. */
const DEFAULT_ROWS: Record<number, string[]> = { 12: [], 460: [] };

/**
 * The fake code host, installed, whose own repository is `repository` and which holds the open rows `rows` (number to the labels it carries), and the writes `blocked` asks of it, in order. `asked` records an
 * operation when it is CALLED, so a write the code host refused is recorded too.
 * @param repository the repository the fake code host is the one of
 * @param rows the open rows the fake holds, by number, with the labels each carries
 */
export function writableHost(repository: string, rows: Record<number, string[]> = DEFAULT_ROWS) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = repository;
  for (const [number, labels] of Object.entries(rows)) world.rows.set(Number(number), fakeRow(world, Number(number), { labels: [...labels] }));
  const asked: Asked[] = [];
  recordAskedWrites(host, asked);
  substituteCodeHost(host);
  return { world, asked };
}

function recordAskedWrites(host: ReturnType<typeof createFakeCodeHost>, asked: Asked[]): void {
  const operations = host.rows as unknown as Record<string, HostOperation>;
  for (const op of ["ensureTriageLabel", "addLabelToRowIn", "commentOnIssue"]) {
    const real = operations[op];
    operations[op] = ({ run: _run, ...request }: RecordedRequest) => { asked.push({ op, ...request }); return real({ ...request, run: NO_RUN }); };
  }
}

/** The declared trackers the tests resolve against: `gh` is a fixture here, never a live tracker. */
export const TRACKERS = [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }];

export const CLAIM_LABEL = `${SESSION_PREFIX}worker-agent-org-460`;

export const rowsOf = (table: Record<string, RowFact>): RowLook => (repository) => table[repository] ?? null;

export const blockedOn = (ref: string) => {
  const parsed = parseDeclaration(["blocked", ref, "which", "tracker?"], { session: "worker-agent-org-460", now: T0 });
  assert.ok("declaration" in parsed, JSON.stringify(parsed));
  return parsed.declaration;
};

export const resolve = (ref: string, table: Record<string, RowFact>) => resolveBlockedRow(blockedOn(ref), { trackers: TRACKERS, look: rowsOf(table), sessionLabel: CLAIM_LABEL });

export const refusalNamed = (result: ReturnType<typeof resolve>): RefusalNamed | null => ("refused" in result ? result.refused : null);

export const refusalOfClose = (result: ReturnType<typeof resolveDone>): RefusalNamed | null => ("refused" in result ? result.refused : null);

/**
 * A row fixture by repository AND number, for the `--on` cases, where the two rows can be in one repository.
 * @param table the rows the fixture holds, keyed by `repository#number`
 */
export const byNumber = (table: Record<string, RowFact>): RowLook => (repository, number) => table[`${repository}#${number}`] ?? null;

/** A port writer fixture: each edge it is asked for is recorded in `edges`. The real writer is `githubTicketAdapter`, tested in `ticket-port.test.ts`. */
export const fakeWriter = (edges: EdgeAttempt[]): BlockerWriter => ({
  addBlocker(ref, blocker) {
    edges.push({ ref, blocker });
  },
});

export const reads = [{ id: "IC_1", url: "u1", body: "VERIFIED: the gate reads it", createdAt: new Date(T0 - 20 * MIN).toISOString() }, { id: "IC_2", url: "u2", body: "VERIFIED: the close names it", createdAt: new Date(T0 - 19 * MIN).toISOString() }];
