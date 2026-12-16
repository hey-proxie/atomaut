// @ts-check
/** The machine `agent-org budget` acts on (HEY-143): its jobserver's socket, its own figures, `systemd-run` and its processes. */
import { execFile, spawn } from "node:child_process";
import { constants } from "node:os";
import { liveSampleSeams, takeSample } from "../host-pressure/sample.ts";
import { pressureState } from "../host-pressure/state.ts";
import { hostSettingsOf } from "../worktree-command.ts";
import { type Budget, budgetFor } from "./budget.ts";
import type { ShareSeams } from "./budget-share.ts";
import { connectJobserver } from "./client.ts";
import { jobserverSocket } from "./socket.ts";

const PROBE_MS = 10_000;
const SIGNAL_EXIT_BASE = 128;
const NOT_STARTED_EXIT = 127;
const FORWARDED = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** What the command reads and does on the machine. */
export type CommandDeps = ShareSeams & Readonly<{
  env: NodeJS.ProcessEnv;
  out: (line: string) => void;
  /** Whether a command can be started in a scope of its own. */
  canScope: () => Promise<boolean>;
  /** Run `argv` with `env`, and answer how it ended. */
  run: (argv: readonly string[], env: NodeJS.ProcessEnv) => Promise<number>;
  pid: number;
  now: () => number;
}>;

/** This machine's jobserver, figures, `systemd-run` and processes, for a caller with `env`. */
export function liveDeps(env: NodeJS.ProcessEnv = process.env): CommandDeps {
  return {
    env, pid: process.pid, now: Date.now,
    out: (line) => void process.stdout.write(`${line}\n`),
    err: (line) => void process.stderr.write(`${line}\n`),
    connect: async () => connectJobserver(jobserverSocket(hostSettingsOf(env).stateDir)),
    local: () => localBudget(env),
    canScope,
    run: runCommand,
  };
}

/** The live runs a caller that cannot ask the board counts: itself. */
const CALLER_ALONE = 1;

/** What this machine's figures, read as `env` names them, give one caller that knows of no lease: the estimate of a board that does not answer. */
async function localBudget(env: NodeJS.ProcessEnv): Promise<Budget> {
  const sample = await takeSample(liveSampleSeams(env));
  const state = "unavailable" in sample ? null : pressureState(sample, null);
  return budgetFor({ unit: null, pid: process.pid }, { sample, state, ledger: [], runs: CALLER_ALONE });
}

/** Whether `systemd-run` starts a scope here. */
const canScope = (): Promise<boolean> => new Promise((done) => {
  execFile("systemd-run", ["--user", "--scope", "--quiet", "--slice-inherit", "--", "true"], { timeout: PROBE_MS }, (err) => done(err === null));
});

/** Run `argv` on this process's terminal with `env`, forwarding the signals that would end this process; 128 + n for one ended by signal n. */
function runCommand(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const [file = "", ...args] = argv;
  return new Promise((done) => {
    const child = spawn(file, args, { stdio: "inherit", env });
    const ended = endingWith(done, forwardSignals((signal) => child.kill(signal)));
    child.on("error", (err) => ended(notStarted(file, err)));
    child.on("close", (code, signal) => ended(exitCodeOf(code, signal)));
  });
}

/** What ends a run: `stop` forwarding signals, then hand its exit code to `done`. */
const endingWith = (done: (code: number) => void, stop: () => void) => (code: number): void => {
  stop();
  done(code);
};

/** A child's exit `code`, or 128 + n for one ended by the `signal` n. PURE. */
const exitCodeOf = (code: number | null, signal: NodeJS.Signals | null): number => code ?? SIGNAL_EXIT_BASE + (signal === null ? 0 : constants.signals[signal]);

/** Hand `forward` each signal that would end this process, until the answer is called. */
function forwardSignals(forward: (signal: NodeJS.Signals) => void): () => void {
  for (const signal of FORWARDED) process.on(signal, forward);
  return () => {
    for (const signal of FORWARDED) process.off(signal, forward);
  };
}

/** Say that `file` did not start, for what `err` says. */
function notStarted(file: string, err: Error): number {
  process.stderr.write(`budget: ${file} did not start: ${err.message}\n`);
  return NOT_STARTED_EXIT;
}
