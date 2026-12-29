/** A board over a fake pool, and the transcript Claude Code would file for a run of `check_here` (HEY-580). */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { writerDirectory, writerFolder } from "../ticket-source/ticket-paths.ts";
import type { Answered, Clock, Placed, ReplayedCall, Tick } from "./check-here.test.support.types.ts";
import type { HereCall, HereFile } from "./check-here.types.ts";
import { checkHereRoute } from "./routes.ts";
import { checksHerePath } from "./store.ts";

export const T0 = Date.parse("2026-12-29T09:14:00Z");

/** The path that starts a check for `from`. */
export const startPath = (from: string): string => ["", "api", "queue", from, "check-here"].join("/");

/** A command `command` that ran and printed `stdout` and `stderr`. */
export function ran(command: string, stdout: string, stderr = ""): ReplayedCall {
  const content = stdout === "" && stderr === "" ? "(Bash completed with no output)" : stdout;
  return { command, result: { stdout, stderr, interrupted: false }, content };
}

/** A board at {@link T0} whose clock the test moves, with the run's private directories on, as `check_here` meets it. */
export function world() {
  const clock = { at: T0 };
  const made = poolFixture({ keys: [], max: 6, now: () => clock.at, privateTmpBase: temporaryDirectory("check-here-tmp-") });
  const reads = readsOf(made);
  const actions = actionsOf(made, clock);
  return { ...made, clock, ...reads, ...actions };
}

/** What a test reads of the board `made`. */
function readsOf(made: ReturnType<typeof poolFixture>) {
  const run = (id: string) => present((made.store.get().writers ?? []).find((each) => each.id === id), "the run");
  const calls = () => callsOf(made);
  const resultOf = (id: string) => present(calls().find((call) => call.id === id)?.result, "the call's result");
  const directoryOf = (id: string): string => writerDirectory(made.settings, id);
  return { run, calls, resultOf, directoryOf };
}

/** The calls the board `made` keeps, none before its first. */
function callsOf(made: ReturnType<typeof poolFixture>): readonly HereCall[] {
  const path = checksHerePath(made.settings.stateDir);
  if (!existsSync(path)) return [];
  const file = JSON.parse(readFileSync(path, "utf8")) as HereFile;
  return file.calls;
}

/** What a test does to the board `made`, whose clock is `clock`. */
function actionsOf(made: ReturnType<typeof poolFixture>, clock: Clock) {
  const api = apiOf(made, clock);
  const tick = () => tickOf(made);
  const start = async (body: Record<string, unknown> = {}, from = "HEY-568"): Promise<string> => startedId(await api("POST", startPath(from), { check: "run the commands", confirm: true, ...body }), tick);
  return { api, tick, start, ...agentOf(made) };
}

/** The routes of `check_here` on the board `made`, at the time of `clock`. */
function apiOf(made: ReturnType<typeof poolFixture>, clock: Clock) {
  const board = { settings: made.settings, store: made.store, now: () => clock.at, wake: () => {} };
  return async (method: string, path: string, body: Record<string, unknown> = {}): Promise<[number, Answered]> => present(await checkHereRoute(board, { method, path, body }), "a check-here route") as [number, Answered];
}

/** What the agent of a run on the board `made` does. */
function agentOf(made: ReturnType<typeof poolFixture>) {
  const seen = (id: string, status: string): Promise<void> => seenAs(made, id, status);
  const transcribe = (id: string, replayed: readonly ReplayedCall[]): void => writeTranscript(made, id, replayed);
  const answers = async (id: string, outcome: Record<string, unknown>): Promise<void> => {
    writeFileSync(join(writerDirectory(made.settings, id), "outcome.json"), JSON.stringify(outcome));
    await seen(id, "working");
    await seen(id, "idle");
  };
  return { seen, transcribe, answers };
}

/** The agent of the run `id` of the board `made` is listed as `status`, and the pool looks. */
async function seenAs(made: ReturnType<typeof poolFixture>, id: string, status: string): Promise<void> {
  made.status.set(herdrName(`writer-${id}`), status);
  await tickOf(made);
}

/** One pass of the pool of `made`, with its work settled. */
async function tickOf(made: ReturnType<typeof poolFixture>): Promise<void> {
  await made.pool.tick();
  await poolWorkSettled();
}

/** The id of the run a start answered with `status` and `answer`, once `tick` has started it. */
async function startedId([status, answer]: [number, Answered], tick: Tick): Promise<string> {
  if (status !== 200) throw new Error(JSON.stringify(answer));
  await tick();
  return answer.id;
}

/** The transcript Claude Code would file for the run `id` of the board `made`, holding `replayed`. */
function writeTranscript(made: ReturnType<typeof poolFixture>, id: string, replayed: readonly ReplayedCall[]): void {
  const folder = writerFolder(made.settings, id);
  const project = join(made.root, "transcripts", folder.replaceAll(/[^A-Za-z0-9]/g, "-"));
  mkdirSync(project, { recursive: true });
  const entries = replayed.flatMap((call, index) => entriesOf(call, { index, cwd: folder }));
  const lines = [{ type: "user", cwd: folder }, ...entries].map((line) => JSON.stringify(line));
  writeFileSync(join(project, `session-${id}.jsonl`), lines.join("\n"));
}

/** The two entries of one replayed `call`, at `placed`: the tool use, and its result 400 ms later. A call with no result has none. */
function entriesOf(call: ReplayedCall, placed: Placed): object[] {
  const id = `toolu_${placed.index}`;
  const made = T0 + 11_000 + placed.index * 4000;
  const use = { type: "assistant", cwd: placed.cwd, timestamp: at(made), message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: call.command } }] } };
  if (call.result === undefined) return [use];
  const block = { type: "tool_result", tool_use_id: id, content: call.content ?? "", is_error: call.isError === true };
  return [use, { type: "user", cwd: placed.cwd, timestamp: at(made + 400), message: { content: [block] }, toolUseResult: call.result }];
}

/** The time `ms` as a transcript writes it. */
function at(ms: number): string {
  return new Date(ms).toISOString();
}
