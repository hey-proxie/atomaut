// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock and the transcripts are fakes in a temporary folder; the pool is driven over them and nothing is spawned
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import type { ClockNow, Role, SaidLine } from "./allowance-fixture.types.ts";

export const MIN = 60_000;
/** 13:00 UTC: the board's clock when the worker is refused. */
export const T0 = Date.UTC(2026, 10, 13, 13, 0, 0);
/** 14:00 UTC, the reset the message names. */
export const RESET = Date.UTC(2026, 10, 13, 14, 0, 0);
export const SAID = "You've hit your session limit · resets 2pm (UTC)";
/** The limit menu as Claude Code 2.1.299 drew it on the host (captured 2026-10-13), with this test's reset. */
export const MENU = [
  `  ⎿  ${SAID}`, "", "   What do you want to do?", "", "   ❯ 1. Stop and wait for limit to reset", "     2. Wait here, then continue automatically shortly",
  "     3. Switch to usage credits", "", "   Enter to confirm · Esc to cancel",
].join("\n");

/** One transcript line as Claude Code writes it: a reply of `role` saying `text` at `at`. */
const line = (role: "user" | "assistant", text: string, at: number): string =>
  JSON.stringify({ type: role, isSidechain: false, timestamp: new Date(at).toISOString(), message: { role, content: [{ type: "text", text }] } });

/** NBF-1 refused at 13:00 with the reset at 14:00 as its last reply, its agent idle, and the board's next pass made. */
export async function refusedIdle() {
  const run = await liveRun();
  run.set(T0);
  run.say("assistant", SAID);
  run.status("idle");
  await run.advance(MIN);
  return run;
}

/**
 * NBF-1 started and seen working, alone on a board of one slot. `garble` writes a transcript tail that nothing can read:
 * a line cut or half-written, with no whole entry after the last one the board read.
 */
export async function liveRun() {
  const runs = await liveRuns(["NBF-1"], 1);
  return {
    ...runs,
    name: herdrName("NBF-1"),
    say: (role: Role, text: string, at?: number) => runs.say("NBF-1", role, { text, at }),
    status: (value: string) => runs.status("NBF-1", value),
    garble: (text: string) => runs.write("NBF-1", text),
  };
}

/**
 * The runs of `keys`, as many started as `max` allows and each started one seen working, on a clock the test moves, from half an hour before {@link T0}. Each started run has a transcript the test writes to with
 * `say(key, …)`; `advance` moves the clock and makes the board's next pass.
 */
export async function liveRuns(keys: readonly string[], max: number) {
  let clock = T0 - 30 * MIN;
  const { made, started, menu } = await tickedPool(keys, max, () => clock);
  const { say, write } = transcriptsOf(made.root, () => clock, started);
  const advance = async (ms: number) => {
    clock += ms;
    await made.pool.tick();
    await nextTurn();
  };
  const prompts = () => made.herdr.calls.filter((arguments_) => arguments_[3] === "prompt" || arguments_[3] === "send-keys");
  return { ...made, menu, say, write, status: (key: string, value: string) => made.status.set(herdrName(key), value), advance, prompts, now: () => clock, set: (at: number) => { clock = at; } };
}

async function tickedPool(keys: readonly string[], max: number, now: ClockNow) {
  const menu = { stays: false };
  const made = poolFixture({ keys, max, now, wait: () => Promise.resolve(menu.stays ? undefined : closeEscaped(made.herdr)) });
  await made.pool.tick();
  const started = keys.filter((key) => made.entry(key).phase === "running");
  for (const key of started) made.status.set(herdrName(key), "working");
  await made.pool.tick();
  return { made, started, menu };
}

/** Clear the screen of each pane the fake `herdr` was sent Esc for, as Claude Code redraws it once a menu is closed. */
function closeEscaped(herdr: ReturnType<typeof poolFixture>["herdr"]): void {
  const { calls, screens } = herdr;
  for (const call of calls) if (call[3] === "send-keys" && call[5] === "esc") screens.delete(String(call[4]));
}

function transcriptsOf(root: string, now: ClockNow, started: readonly string[]) {
  const directory = join(root, "transcripts", "-ticket-folder");
  mkdirSync(directory, { recursive: true });
  const say = transcriptSayer(directory, now);
  for (const key of started) {
    say(key, "user", { text: "Read the brief and follow it." });
    say(key, "assistant", { text: "Reading the brief." });
  }
  return { say, write: (key: string, text: string) => writeStamped(transcriptFileOf(directory, key), text, now()) };
}

function transcriptSayer(directory: string, now: ClockNow) {
  const lines = new Map<string, string[]>();
  return (key: string, role: Role, { text, at = now() }: SaidLine) => {
    const said = [...(lines.get(key) ?? []), line(role, text, at)];
    lines.set(key, said);
    writeStamped(transcriptFileOf(directory, key), `${said.join("\n")}\n`, at);
  };
}

function transcriptFileOf(directory: string, key: string): string {
  return join(directory, `session-${herdrName(key)}.jsonl`);
}

function writeStamped(file: string, text: string, at: number): void {
  writeFileSync(file, text);
  utimesSync(file, new Date(at), new Date(at));
}

function nextTurn(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve); });
}
