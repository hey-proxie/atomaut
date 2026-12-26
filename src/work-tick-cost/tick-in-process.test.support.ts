/**
 * One tick of `work-tick.ts` in the test's own process, starting no program: the gate and `wake` are answers, the roster is unread, and the code host is the fake's.
 * What the real hands do (the processes, the preload, the signals) is the end-to-end files' subject.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { SpawnSyncReturns } from "node:child_process";
import { newRun, tickCostPath, tickFrom, type TickHands } from "../work-tick-program.ts";
import { completionPath, readCompletion } from "../lib/state-files/tick-completion.ts";
import { tickMarkerPath } from "../ticks/work-tick-health.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { Answer, ExitStep, Kept, Said, TickAnswers, TickFunction, TickRead } from "./tick-in-process.types.ts";

export type { Answer, TickAnswers, TickRead } from "./tick-in-process.types.ts";

class Exited {
  readonly code: number;

  constructor(code: number) {
    this.code = code;
  }
}

const returned = ({ status = 0, stdout = "", stderr = "", error }: Answer): SpawnSyncReturns<string> =>
  ({ status, stdout, stderr, error, pid: 1, signal: null, output: [] });

/**
 * One tick over the ledger in `directory`, which a second call shares, as two ticks of one host do.
 * @param directory the folder holding the ledger and everything the tick leaves beside it
 * @param answers what the gate, `wake` and the code host answer
 */
export function tickHere(directory: string, answers: TickAnswers = {}): TickRead {
  return tickWithHost(directory, answers, answers.host ?? createFakeCodeHost());
}

/**
 * One tick that keeps the configured code host, whose `gh` the test must answer (the test answers the programs it starts).
 * @param directory the folder holding the ledger and everything the tick leaves beside it
 * @param answers what the gate, `wake` and the hands answer; `host` is not read
 */
export function tickWithConfiguredHost(directory: string, answers: Omit<TickAnswers, "host"> = {}): TickRead {
  return tickWithHost(directory, answers, null);
}

function tickWithHost(directory: string, answers: TickAnswers, host: ReturnType<typeof createFakeCodeHost> | null): TickRead {
  const ledger = join(directory, "ledger.jsonl");
  const said: Said = { stdout: [], stderr: [] };
  const delivered: string[] = [];
  const atExit: ExitStep[] = [];
  const hands = handsOf(answers, { delivered, atExit });
  substituteCodeHost(host);
  const status = exitOf(() => outsideAUnit(() => tickFrom(newRun(ledger, ["wake.ts"], hands), ledger)), said);
  for (const act of atExit) act();
  forgetActivation();
  return { status, stdout: said.stdout.join(""), stderr: said.stderr.join(""), delivered, ...leftBeside(ledger) };
}

/**
 * Runs `act` without systemd's `INVOCATION_ID`. GitHub's machines run a job inside a unit, and a tick that finds the variable asks `systemctl` about its own unit.
 * @param act the tick
 */
function outsideAUnit(act: ExitStep): void {
  const { INVOCATION_ID: given } = process.env;
  try {
    delete process.env.INVOCATION_ID;
    act();
  } finally {
    if (given !== undefined) process.env.INVOCATION_ID = given;
  }
}

function handsOf({ gate = () => ({}), wake = () => ({}), hands = {} }: TickAnswers, { delivered, atExit }: Kept): TickHands {
  return {
    ...quietHands(),
    gate: (spansPath) => returned(gate(spansPath)),
    wake: (_command, input) => {
      delivered.push(input);
      return returned(wake(input));
    },
    atExit: (act) => void atExit.push(act),
    ...hands,
  };
}

/** Nothing to say before the gate, no roster, and an exit that throws its code. */
function quietHands(): Omit<TickHands, "gate" | "wake" | "atExit"> {
  return {
    versionLine: () => "atomaut (in this process)",
    seats: () => [],
    chairmanPath: () => [],
    snapshot: () => "SNAPSHOT OFF: in this process",
    agents: () => null,
    tidy: () => undefined,
    exit: leave,
  };
}

const leave = (code: number): never => {
  throw new Exited(code);
};

function exitOf(tick: TickFunction, said: Said): number {
  const restore = capture(said);
  try {
    return codeThrownBy(tick);
  } finally {
    restore();
  }
}

function codeThrownBy(tick: TickFunction): number {
  try {
    tick();
    throw new Error("the tick returned without an exit");
  } catch (error) {
    if (error instanceof Exited) return error.code;
    throw error;
  }
}

function capture({ stdout, stderr }: Said): ExitStep {
  const real = { out: process.stdout.write, err: process.stderr.write, log: console.log };
  process.stdout.write = ((text: string) => (stdout.push(text), true)) as typeof process.stdout.write;
  process.stderr.write = ((text: string) => (stderr.push(text), true)) as typeof process.stderr.write;
  console.log = (line: unknown) => void stdout.push(`${String(line)}\n`);
  return () => {
    process.stdout.write = real.out;
    process.stderr.write = real.err;
    console.log = real.log;
  };
}

function leftBeside(ledger: string): Pick<TickRead, "lines" | "record" | "markerLeft"> {
  const cost = tickCostPath(ledger);
  const record = completionPath(ledger);
  return {
    lines: isFile(cost) ? readFileSync(cost, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [],
    record: isFile(record) ? readCompletion(record) : null,
    markerLeft: existsSync(tickMarkerPath(ledger)),
  };
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
