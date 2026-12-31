// @ts-check
/**
 * The scratch herdr `herdr:restart-check` restarts (HEY-32): its transient unit, the calls made of it, and the stand-in program that runs in its panes.
 *
 * NOTHING OF THE HOST'S HERDR IS CHANGED: every herdr call names the scratch session and carries none of this process's `HERDR_*` variables, the unit unsets them (a socket path among them would reach the host's server),
 * and `systemctl` and `systemd-run` name the scratch unit only. The unit ends by itself after `UNIT_LIMIT_SECONDS` if this process is killed before it can stop it.
 * @module
 */
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { herdrAnswer } from "../../agents/herdr-agents.ts";
import type { ExecResult } from "../../plugins/manifest/dependencies.types.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { HERDR_CALL_MS } from "../../ticket-mode/pool/pool-herdr.ts";
import type { HerdrAsync } from "../../ticket-mode/pool/pool-herdr.types.ts";
import type { ReadyCheck, RestartCheckSeams, Scratch } from "./herdr-restart-scratch.types.ts";

/** What ended the check before it could observe the pass. Its message is said as it is. */
export class CheckFailedError extends Error {
  override name = "CheckFailedError";
}

/** The most bytes of a Unix socket's path Linux takes. */
const SOCKET_PATH_MAX = 107;
/** How many looks, one {@link LOOK_MS} apart, herdr and the stand-ins are given to be there. */
const LOOKS = 60;
export const LOOK_MS = 1000;
/** After how long systemd ends the scratch unit itself, when nothing stopped it. */
const UNIT_LIMIT_SECONDS = 600;
/** herdr's variables. A transient unit inherits the user manager's environment, where one of the host's herdr would point the scratch server at it. */
const HERDR_VARIABLES = ["HERDR_SOCKET_PATH", "HERDR_SESSION", "HERDR_ENV", "HERDR_BIN_PATH", "HERDR_PANE_ID", "HERDR_TAB_ID", "HERDR_WORKSPACE_ID"];
/** What `systemctl stop` says of a unit that is not there: it had ended, and `--collect` removed it. */
const UNIT_GONE = /Unit \S+ not loaded\.?$/;
/** The line a stand-in prints each time it starts, before the number of that start. It tells a restored screen from one still empty. */
export const STARTED = "stand-in start";

/** The stand-in program: it counts its start in its run's folder, shows an interrupted session's screen in one write, and keeps what it is sent. */
export const STAND_IN = String.raw`#!/bin/sh
echo start >> starts.txt
printf '${STARTED} %s\n⎿  Interrupted · What should Claude do instead?\n\n> ' "$(($(wc -l < starts.txt)))"
while IFS= read -r line; do printf '%s\n' "$line" >> prompts.txt; done
`;

/** The herdr program `herdrPath`, as a scratch herdr of its own in a new temporary directory, its programs run as `seams` says. */
export function scratchIn(herdrPath: string, seams: RestartCheckSeams): Scratch {
  const host = seams.env ?? process.env;
  const session = `restart-check-${randomBytes(2).toString("hex")}`;
  const temporary = mkdtempSync(join(temporaryRoot(session), "aohrc-"));
  return {
    tmp: temporary, session, herdrPath, ...runnersOf(seams),
    unit: `atomaut-herdr-check-${process.pid}-${randomBytes(3).toString("hex")}`,
    standIn: join(temporary, "bin", "claude"),
    env: scratchEnvironment(temporary, host.PATH ?? ""),
    withoutEnv: Object.keys(host).filter((name) => name.startsWith("HERDR_")),
  };
}

/**
 * The system's temporary directory, or `/tmp` when the scratch herdr's socket under it would be too long a path: a run's private `TMPDIR` is long already.
 * @param session the scratch session, which the socket's path names
 */
export function temporaryRoot(session: string): string {
  const socket = join(tmpdir(), "aohrc-XXXXXX", "c", "herdr", "sessions", session, "herdr-client.sock");
  return Buffer.byteLength(socket) <= SOCKET_PATH_MAX ? tmpdir() : "/tmp";
}

/** How the scratch herdr's programs are run, waited on and read: the machine's own, or what `seams` replaces. */
const runnersOf = (seams: RestartCheckSeams): Pick<Scratch, "exec" | "wait" | "readEnviron" | "halt"> => ({
  exec: seams.exec ?? realExecAsync,
  wait: seams.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms))),
  readEnviron: seams.readEnviron,
  halt: () => haltWhen(seams.stopped),
});

/** Fails the check when `stopped` has been aborted. */
function haltWhen(stopped: AbortSignal | undefined): void {
  if (stopped?.aborted === true) throw new CheckFailedError("stopped by a signal");
}

/** The environment of the scratch herdr and its panes: every folder under `temporary`, and the stand-ins first on `hostPath`. */
function scratchEnvironment(temporary: string, hostPath: string): Record<string, string> {
  const home = join(temporary, "h");
  return {
    HOME: home, XDG_CONFIG_HOME: join(temporary, "c"), XDG_DATA_HOME: join(home, "data"), XDG_STATE_HOME: join(home, "state"), XDG_CACHE_HOME: join(home, "cache"),
    TMPDIR: temporary, SHELL: "/bin/sh", PATH: `${join(temporary, "bin")}:${hostPath}`,
  };
}

/** Writes the stand-in program of `scratch` and its herdr's config, which asks nothing of the network. */
export function prepare(scratch: Scratch): void {
  const config = join(scratch.env.XDG_CONFIG_HOME, "herdr");
  for (const directory of [join(scratch.tmp, "bin"), scratch.env.HOME, config]) mkdirSync(directory, { recursive: true });
  writeFileSync(scratch.standIn, STAND_IN);
  chmodSync(scratch.standIn, 0o755);
  writeFileSync(join(config, "config.toml"), "onboarding = false\n[update]\nversion_check = false\nmanifest_check = false\n");
}

/** Starts the server of `scratch` in a transient unit of its own. @returns why systemd would not, or null */
export async function startUnit(scratch: Scratch): Promise<string | null> {
  const { unit, env, herdrPath, session } = scratch;
  const answer = await runProgram(scratch, "systemd-run", [
    "--user", `--unit=${unit}`, "--collect", "--property=KillMode=control-group", `--property=RuntimeMaxSec=${UNIT_LIMIT_SECONDS}`,
    `--property=UnsetEnvironment=${[...new Set([...HERDR_VARIABLES, ...scratch.withoutEnv])].join(" ")}`,
    ...Object.entries(env).map(([name, value]) => `--setenv=${name}=${value}`),
    herdrPath, "--session", session, "server",
  ]);
  return answer.status === 0 ? null : reasonOf(answer);
}

/** Runs `program` with `arguments_` through the programs of `scratch`, in this process's environment: `systemd-run`, `systemctl` and `tailscale`. */
export const runProgram = (scratch: Scratch, program: string, arguments_: readonly string[]): Promise<ExecResult> => scratch.exec(program, arguments_, { timeoutMs: HERDR_CALL_MS });

/** The first line a program that failed said, or its exit status when it said nothing, from its `answer`. */
export const reasonOf = (answer: ExecResult): string => answer.stderr.trim().split("\n", 1)[0] || `exit ${answer.status}`;

/** Restarts the scratch unit of `scratch`, and no other. */
export async function restartUnit(scratch: Scratch): Promise<void> {
  const answer = await runProgram(scratch, "systemctl", ["--user", "restart", scratch.unit]);
  if (answer.status !== 0) throw new CheckFailedError(`the scratch herdr was not restarted: ${reasonOf(answer)}`);
}

/** Stops the scratch unit of `scratch`. @returns why it would not stop, or nothing when it stopped or is gone */
export async function stopUnit(scratch: Scratch): Promise<string> {
  const answer = await runProgram(scratch, "systemctl", ["--user", "stop", scratch.unit]);
  const refusal = answer.status === 0 ? "" : reasonOf(answer);
  return UNIT_GONE.test(refusal) ? "" : refusal;
}

/** When the herdr of the unit of `scratch` last started, read as the board reads `atomaut-herdr.service`'s. */
export async function unitStart(scratch: Scratch): Promise<string | null> {
  const answer = await runProgram(scratch, "systemctl", ["--user", "show", scratch.unit, "-p", "ExecMainStartTimestampMonotonic", "--value"]);
  const started = answer.status === 0 ? answer.stdout.trim() : "";
  return started === "" || started === "0" ? null : started;
}

/** Runs the herdr of `scratch` with `arguments_`, in its environment and with none of this process's `HERDR_*` variables. */
const runHerdr = (scratch: Scratch, arguments_: readonly string[]): Promise<ExecResult> => herdrRun(scratch, ["--session", scratch.session, ...arguments_], HERDR_CALL_MS);

/** Runs the herdr program of `scratch` with `arguments_`, which name the session, for at most `timeoutMs`. */
async function herdrRun(scratch: Scratch, arguments_: readonly string[], timeoutMs: number): Promise<ExecResult> {
  scratch.halt();
  return await scratch.exec(scratch.herdrPath, arguments_, { timeoutMs, env: scratch.env, withoutEnv: scratch.withoutEnv });
}

/** What the herdr of `scratch` answers the call `arguments_` of the check's own. A refusal ends the check. */
export async function asked(scratch: Scratch, arguments_: readonly string[]): Promise<string> {
  const answer = await runHerdr(scratch, arguments_);
  if (answer.status !== 0) throw new CheckFailedError(`herdr refused ${arguments_.slice(0, 2).join(" ")}: ${reasonOf(answer)}`);
  return answer.stdout;
}

/** Waits for the herdr of `scratch` to answer a listing, or fails saying `when` it did not. Asked without the refusal said, as a server that is starting refuses. */
export async function awaitAnswer(scratch: Scratch, when: string): Promise<void> {
  const answered = await isReadyWithin(scratch, async () => await refusalFrom(scratch, ["agent", "list"]) === "");
  if (!answered) throw new CheckFailedError(`the scratch herdr did not answer ${when}`);
}

/** Why the herdr of `scratch` refused `arguments_`, or nothing when it took them. */
export async function refusalFrom(scratch: Scratch, arguments_: readonly string[]): Promise<string> {
  const answer = await runHerdr(scratch, arguments_);
  return answer.status === 0 ? "" : reasonOf(answer);
}

/** The herdr of `scratch` as the pool calls it: the arguments name the session already, and a refusal is thrown with herdr's own reason and printed nowhere, as the check asks again until it gives up. */
export const poolHerdr = (scratch: Scratch): HerdrAsync => async (arguments_, timeoutMs = HERDR_CALL_MS) =>
  herdrAnswer(arguments_, await herdrRun(scratch, arguments_, timeoutMs), { echo: false });

/** Looks until `isReady` holds, at most {@link LOOKS} times, waiting as `scratch` does. @returns whether it became ready */
export async function isReadyWithin(scratch: Scratch, isReady: ReadyCheck): Promise<boolean> {
  for (let look = 0; look < LOOKS; look += 1) {
    if (await isReadyNow(scratch, isReady)) return true;
    await scratch.wait(LOOK_MS);
  }
  return false;
}

/** One look for `isReady`. A check of `scratch` that was asked to end fails here instead. */
async function isReadyNow(scratch: Scratch, isReady: ReadyCheck): Promise<boolean> {
  scratch.halt();
  return await isReady();
}
