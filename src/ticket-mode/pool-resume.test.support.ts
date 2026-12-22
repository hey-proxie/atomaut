/**
 * Split out of `src/ticket-mode/pool-resume.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: FIRST_RETRY_MS, INTERRUPTED, MIN, NEXT_PASS_MS, PANES, T0, createAnswer, createdWith, liveRuns, lostEnvironmentOnAgent, movableReads, reseatWithCreate, restartIdle, restartedHolding, restoredWithoutEnvironment, startsOf, stopOnIdleWatchRead, writeTranscript.
 */
// @ts-check

import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { poolFixture } from "./pool-fixture.ts";
import { herdrName } from "./pool.ts";
import { ticketDir } from "./ticket-paths.ts";
import { RESUME_PROMPT, type RestartReads } from "./pool-resume.ts";
import { replace, type Entry } from "./queue/queue-entries-and-outcomes.ts";
import type { PoolDeps } from "./pool-context.ts";
import { herdrThroughClient, type ExecAsync } from "./pool-herdr.ts";
import { createOutsideClient } from "./outside-client.ts";
import { createCallLedger } from "./call-outcomes.ts";
import { agentStarted, LONE_AGENT_PANE } from "./background-transcript-fixture.ts";

export const MIN = 60_000;

export const T0 = Date.UTC(2026, 9, 25, 15, 0, 0);

export const INTERRUPTED = "⎿  Interrupted · What should Claude do instead?\n\n> ";

export const PANES = { "NBF-1": "w1:p1", "NBF-2": "w2:p1" } as const;

export /** Have `run` stop NBF-1 while the idle watch reads its pane. */
function stopOnIdleWatchRead(run: Awaited<ReturnType<typeof liveRuns>>): void {
  const { herdr, pool } = run;
  const answer = herdr.run;
  herdr.run = (args: string[]) => {
    const isIdleWatchRead = args[3] === "read" && !args.includes("--lines");
    if (isIdleWatchRead) void pool.stop("NBF-1");
    return answer(args);
  };
}

export /** The calls that opened a workspace, with the `--env` pairs each carried, in order. */
const createdWith = (calls: readonly string[][]) => calls.filter((args) => args.includes("workspace") && args.includes("create"))
  .map((args) => Object.fromEntries(args.flatMap((arg, at) => (args[at - 1] === "--env" ? [[arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]] : []))));

export /** The `agent start` calls: the pane each started in and what followed `--` (the first prompt, then the flags). */
const startsOf = (calls: readonly string[][]) => calls.filter((args) => args[2] === "agent" && args[3] === "start").map((args) => ({ pane: args[args.indexOf("--pane") + 1], tail: args.slice(args.indexOf("--") + 1) }));

export /** A run noted as lacking its environment while it worked, now idle with a lone background agent in its transcript and one pass run; its note's wait ends at `until`, when given. */
async function lostEnvironmentOnAgent(until?: number) {
  const { run, before } = await restoredWithoutEnvironment();
  await run.advance(30_000);
  if (until !== undefined) run.write("NBF-1", { kind: "working", reason: "the review runs", until: new Date(until).toISOString() });
  writeTranscript(run.root, "NBF-1", agentStarted);
  run.herdr.screens.set("w1:p1", LONE_AGENT_PANE);
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  const reseats = () => createdWith(run.herdr.calls).length - before;
  return { run, reseats };
}

export /** Write `lines` as the transcript of the run `key`, where the pool of the fixture at `root` looks for its session. */
function writeTranscript(root: string, key: string, lines: readonly string[]): void {
  const dir = join(root, "transcripts", "-ticket-folder");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `session-${herdrName(key)}.jsonl`), `${lines.join("\n")}\n`);
}

export /** One live run whose pane herdr restored without its environment after a restart of herdr's service, and the number of workspaces opened so far. */
async function restoredWithoutEnvironment() {
  const run = await liveRuns(["NBF-1"]);
  const before = createdWith(run.herdr.calls).length;
  run.held.herdr = "2";
  run.herdr.restoreWithoutEnvironment();
  return { run, before };
}

export /** `keys` started and seen working, each with a `working` note written at T0, on a clock a test moves, by one pool over `deps`. */
async function liveRuns(keys: readonly string[] = ["NBF-1", "NBF-2"], deps: Partial<PoolDeps> = {}, beforeStart: (herdr: ReturnType<typeof poolFixture>["herdr"]) => void = () => {}) {
  let clock = T0;
  const { held, reads } = movableReads();
  const made = poolFixture({ keys, max: 3, now: () => clock, restartReads: reads });
  /** Set to herdr's reason to have it refuse every prompt with it; `tried` counts the prompts it refused. */
  const refusing: { reason: string | null; tried: number } = { reason: null, tried: 0 };
  const herdr = (args: string[]): string => {
    if (refusing.reason !== null && args[3] === "prompt") refusing.tried += 1;
    if (refusing.reason !== null && args[3] === "prompt") throw Object.assign(new Error("herdr exited 1"), { stderr: `${refusing.reason}\n` });
    return made.herdr.run(args);
  };
  const pool = made.restart({ restartReads: reads, herdr, ...deps });
  beforeStart(made.herdr);
  await pool.tick();
  for (const key of keys) made.status.set(herdrName(key), "working");
  await pool.tick();
  const write = (key: string, outcome: Record<string, unknown>) => {
    const file = join(ticketDir(made.settings, key), "outcome.json");
    writeFileSync(file, JSON.stringify(outcome));
    utimesSync(file, new Date(clock), new Date(clock));
  };
  for (const key of keys) write(key, { kind: "working", reason: `${key}: step 2 of 7`, currentStep: 2 });
  await pool.tick();
  const agentCalls = () => made.herdr.calls.filter((args) => args[2] === "agent" && ["prompt", "read", "send-keys", "get"].includes(args[3] ?? ""));
  const prompts = (pane: string) => made.herdr.calls.filter((args) => args[3] === "prompt" && args[4] === pane).map((args) => String(args[5]));
  const resumes = (pane: string) => prompts(pane).filter((text) => text.startsWith(RESUME_PROMPT));
  const advance = async (ms: number) => { clock += ms; await pool.tick(); await new Promise<void>((resolve) => { setImmediate(resolve); }); };
  const restartHerdrAt = (start: string): void => { held.herdr = start; };
  return { ...made, pool, held, refusing, write, agentCalls, prompts, resumes, advance, restartHerdrAt, now: () => clock };
}

export /** Restart reads a test moves: the boot id and herdr's start time. */
function movableReads() {
  const held = { boot: "boot-1", herdr: "1" };
  const reads: RestartReads = { bootId: () => held.boot, herdrStart: () => held.herdr };
  return { held, reads };
}

export /** The board's wait before its first retry of a run that crashed on a transient failure (`crash-retry.ts`). */
const FIRST_RETRY_MS = 30_000;

export /** A pass after the one that queued the retry: the queued run is started in it. */
const NEXT_PASS_MS = 1_000;

export /**
 * One live run whose herdr calls go through the one outside client, over the fixture's fake herdr, with each `workspace create` answered as `create.answer` says: by the fake, cut at its bound as a herdr that
 * never answers is, or refused by herdr for a reason that is not transient (after a person stops the run, for `stopped`), as `answer` says after the first. The run has taken the `fallbacks` given (A11-494). Then herdr restarts and restores its pane without its
 * environment, its agent idle at its prompt, and one pass runs.
 */
async function reseatWithCreate(answer: "fake" | "cut" | "refused" | "stopped", fallbacks?: Entry["fallbacks"]) {
  const create = { answer: "fake" as typeof answer, stop: () => {} };
  const fake: { run: (args: string[]) => string } = { run: () => assert.fail("herdr called before the fixture") };
  const exec: ExecAsync = async (_file, args) => {
    const creating = args.includes("workspace") && args.includes("create");
    const answered = creating ? createAnswer(create) : undefined;
    if (answered !== undefined) return answered;
    try {
      return { status: 0, stdout: fake.run([...args]), stderr: "", signal: null };
    } catch (err) {
      return { status: 1, stdout: "", stderr: String((err as { stderr?: unknown }).stderr ?? (err as Error).message), signal: null };
    }
  };
  const herdrAsync = herdrThroughClient({ outside: createOutsideClient({ ledger: createCallLedger(() => T0), sleep: async () => undefined }), exec, echo: false });
  const run = await liveRuns(["NBF-1"], { herdrAsync }, (herdr) => { fake.run = herdr.run; });
  const before = createdWith(run.herdr.calls).length;
  if (fallbacks !== undefined) run.store.set(replace(run.store.get(), "NBF-1", (entry) => ({ ...entry, fallbacks })));
  create.stop = () => run.pool.stop("NBF-1");
  create.answer = answer;
  await restartIdle(run);
  return { run, before, create };
}

export /** What herdr answers a `workspace create` with, as the answer of `create` says: undefined for the fake's own answer, a call cut at its bound, or a refusal, after `create.stop` for `stopped`. */
function createAnswer(create: Readonly<{ answer: "fake" | "cut" | "refused" | "stopped"; stop: () => void }>): Awaited<ReturnType<ExecAsync>> | undefined {
  if (create.answer === "fake") return undefined;
  if (create.answer === "cut") return { status: null, stdout: "", stderr: "spawn herdr ETIMEDOUT", spawnError: "spawn herdr ETIMEDOUT", signal: "SIGTERM" };
  if (create.answer === "stopped") create.stop();
  return { status: 1, stdout: "", stderr: "{\"error\":{\"code\":\"invalid_cwd\"}}\n", signal: null };
}

export /** herdr's service restarts and restores the pane without its environment, with the agent idle at its prompt, and one pass runs. */
async function restartIdle(run: Awaited<ReturnType<typeof liveRuns>>): Promise<void> {
  run.restartHerdrAt("2");
  run.herdr.restoreWithoutEnvironment();
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
}

export /** One live run whose pane holds `env` after a restart of herdr's service, one pass run with its agent idle, and the number of workspaces opened before it. */
async function restartedHolding(env: Record<string, string>) {
  const run = await liveRuns(["NBF-1"]);
  run.held.herdr = "2";
  run.herdr.envs.set("w1:p1", env);
  const before = createdWith(run.herdr.calls).length;
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  return { run, opened: createdWith(run.herdr.calls).length - before };
}
