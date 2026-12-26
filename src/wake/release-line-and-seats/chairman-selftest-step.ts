/**
 * The tick's step for the chairman's path: runs the messaging self-test as a child when one is due, and delivers the report it names to `ceo`.
 */
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { herdrReason } from "../../agents/herdr-agents.ts";
import { liveToolVersion } from "../../lib/versions/tool-version.ts";
import { readState as readSelftestState, selftestPaths, worthAChild } from "../../messaging/selftest/selftest-state.ts";
import { commandProgram } from "../../command-program.ts";
import { handoffQueuePath, ledgerPathFrom, queueHandoff } from "../seat-reset.ts";
import type { AskedSelftest, SelftestAnswerGiven, SelftestAsker, SelftestChild, SelftestStepDependencies, SelftestTickAnswer } from "./chairman-selftest-step.types.ts";
/** The most the self-test's tick call may take: it never waits for a seat (it remembers a queued entry), so this is a herdr call or two and a hung child is killed, not waited on. */
const SELFTEST_STEP_TIMEOUT_MS = 120_000;

/** Reads the self-test's state file from the home directory, for the question whether a run is due. */
const readSelftestStateFile = () => readSelftestState(selftestPaths(homedir()).state);

/**
 * THE TICK'S STEP FOR THE CHAIRMAN'S PATH (#3540): after a release that touched the messaging code, the queue or the roster's readers, send ONE synthetic inbound through it and read
 * the result. `messaging/selftest/selftest.ts --tick` DECIDES (a pure function of two tags and a file list, so a quiet tick costs one `git` call and no turn), runs, and prints one JSON line;
 * this step only delivers what that line says is owed to `ceo`. It is the queue's writer because `src/messaging/` may not name the queue, and a RED goes to `ceo`'s queue and NEVER to the chairman.
 *
 * Run as a CHILD so a self-test that throws or hangs costs this step and not the tick. A quiet tick starts no process: the question is answered from the state file and the tag, since a tick that does nothing is pinned at one node by a test. A line that cannot be read says so on every tick, as a seat that cannot be started does.
 *
 * @param [deps] the child's seams: the spawner, the program, the queue file, the clock and the question
 * @param deps.spawn the spawner of the child, `spawnSync` by default
 * @param deps.program the program the child runs, `messaging:selftest` by default
 * @param deps.queueFile the queue the report is written to, the handoff queue by default
 * @param deps.now the clock's reading, for the queue entry and the question
 * @param deps.ask the question, injectable for a test
 * @returns one line per thing worth a journal read; `[]` when the self-test had nothing to say
 */
export function checkChairmanPath({ spawn = spawnSync, program = commandProgram("messaging:selftest"), queueFile = handoffQueuePath(ledgerPathFrom([])), now = Date.now(),
  ask = () => worthAChild({ state: readSelftestStateFile(), current: liveToolVersion(), now }) }: SelftestStepDependencies = {}): string[] {
  const answered = askedWhether(ask);
  if ("refusal" in answered) return [answered.refusal];
  if (!answered.asked.spawn) return answered.asked.line === null ? [] : [answered.asked.line];
  const child = spawn(process.execPath, [program, "--tick"], { encoding: "utf8", timeout: SELFTEST_STEP_TIMEOUT_MS });
  return answerLines({ child, queueFile, now });
}

/**
 * Whether a run is due, or the line that says it could not be asked. PURE apart from the question itself.
 * @param ask the question
 */
function askedWhether(ask: SelftestAsker): AskedSelftest {
  try {
    return { asked: ask() };
  } catch (error) {
    return { refusal: `MESSAGING SELFTEST NOT RUN: it could not be asked whether a run is due (${herdrReason(error)})` };
  }
}

/**
 * The lines the finished child's answer owes: its report goes to `ceo`'s queue, and its lines go to the tick.
 * @param given the finished child, the queue the report is written to and the clock's reading
 * @param given.child the finished self-test child
 * @param given.queueFile the queue the report is written to
 * @param given.now the clock's reading, for the queue entry
 */
function answerLines({ child, queueFile, now }: SelftestAnswerGiven): string[] {
  const answer = tickAnswerOf(child);
  if (answer === null) return [childRefusalLine(child)];
  if (typeof answer.report === "string") queueHandoff(queueFile, { session: "ceo", prompt: answer.report, decision: false, fyi: false, now });
  return answer.lines ?? [];
}

/**
 * The JSON line the self-test child printed as its answer, or `null` when the child exited non-zero or its last line is not JSON. PURE.
 * @param child the finished self-test child
 */
function tickAnswerOf(child: SelftestChild): SelftestTickAnswer | null {
  const lastLine = String(child.stdout ?? "").trim().split("\n").at(-1) ?? "";
  try {
    return child.status === 0 ? JSON.parse(lastLine) : null;
  } catch {
    return null;
  }
}

/**
 * The line that says the self-test child's run could not be read: its error when it has one, else its exit and the first line of its stderr.
 * @param child the finished self-test child, whose answer could not be read
 */
function childRefusalLine(child: SelftestChild): string {
  return `MESSAGING SELFTEST NOT RUN: ${child.error ? herdrReason(child.error) : `exit ${child.status}, ${String(child.stderr ?? "").trim().split("\n", 1)[0] || "no message"}`}`;
}
