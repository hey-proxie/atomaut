/**
 * `row-claim <command>` IN THE TEST'S OWN PROCESS: the command past its guards, over the fake code host, with a home of its own. It answers what a child process
 * answered (stdout, stderr and the exit status), so a test of the command starts no program. The entry's guards and its start stay in `row-claim-command.e2e.test.ts`.
 * Each call is one command: the home, and with it the registry and the ledgers, outlives a call as it outlives a process on a host.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "../host/host-config.ts";
import { runCommand } from "../row-claim-program.ts";
import { ledgerPathFrom } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { sparePathsFrom } from "../wake/session-endings.ts";
import type { ClaimHome, CommandCapture, CommandRun, RestoreEnvironment, StreamCapture } from "./command-in-process.test.support.types.ts";

export type { ClaimHome } from "./command-in-process.test.support.types.ts";

/**
 * A home of its own and a state directory in it, named through the override `stateEntryPath` reads at every call (the host's declaration is read once a process, so
 * a home alone would not move the state). Returns the home and where its spare registry is.
 */
export function openClaimHome(): ClaimHome {
  const home = mkdtempSync(join(tmpdir(), "row-claim-home-"));
  const restore = enterHome(home);
  const close = () => {
    restore();
    rmSync(home, { recursive: true, force: true });
  };
  return { home, registry: sparePathsFrom(ledgerPathFrom([])).registry, close };
}

/**
 * Makes `home` the process's home, its state directory beside it.
 * @param home the directory
 */
function enterHome(home: string): RestoreEnvironment {
  const state = join(home, "state");
  mkdirSync(state);
  writeFileSync(join(state, SHADOW_COPY_MARKER), "");
  const before = [["HOME", process.env.HOME], [SHADOW_STATE_DIR_ENV, process.env[SHADOW_STATE_DIR_ENV]]] as const;
  process.env.HOME = home;
  process.env[SHADOW_STATE_DIR_ENV] = state;
  return () => {
    for (const [name, value] of before) restoreEnvironment(name, value);
  };
}

function restoreEnvironment(name: string, value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

/**
 * Runs the command and collects what it said.
 * @param argv the command's arguments, as after `row-claim.ts`
 */
export function runRowClaim(argv: string[]): CommandRun {
  const capture = startCapture();
  try {
    runCommand(argv);
    return { ...capture.said(), status: Number(process.exitCode) };
  } finally {
    capture.stop();
  }
}

/** Takes over both streams and the exit status, until `stop` gives them back. */
function startCapture(): CommandCapture {
  const stdout = captured("stdout");
  const stderr = captured("stderr");
  const exitBefore = process.exitCode;
  process.exitCode = 0;
  const stop = () => {
    process.exitCode = exitBefore;
    stdout.stop();
    stderr.stop();
  };
  return { said: () => ({ stdout: stdout.text(), stderr: stderr.text() }), stop };
}

/**
 * Collects one stream's writes until `stop` is called.
 * @param name which stream
 */
function captured(name: "stdout" | "stderr"): StreamCapture {
  const stream = process[name];
  const write = stream.write;
  const chunks: string[] = [];
  stream.write = ((chunk: string) => {
    chunks.push(chunk);
    return true;
  }) as typeof stream.write;
  return { text: () => chunks.join(""), stop: () => { stream.write = write; } };
}
