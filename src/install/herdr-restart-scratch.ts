// @ts-check
/**
 * The scratch herdr `herdr:restart-check` restarts (HEY-32): its transient unit, the calls made of it, and the stand-in program that runs in its panes.
 *
 * NOTHING OF THE HOST'S HERDR IS CHANGED: every herdr call names the scratch session and carries none of this process's `HERDR_*` variables (a socket path among them would reach the host's server), and `systemctl` and
 * `systemd-run` name the scratch unit only. The unit ends by itself after `UNIT_LIMIT_SECONDS` if this process is killed before it can stop it.
 * @module
 */
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { herdrAnswer } from "../herdr-agents.ts";
import type { ExecResult } from "../plugins/manifest.ts";
import { realExecAsync } from "../plugins/real-seams.ts";
import { HERDR_CALL_MS, type ExecAsync, type HerdrAsync } from "../ticket-mode/pool-herdr.ts";

/** What a test replaces: the programs (`systemd-run`, `systemctl`, `herdr`, `tailscale`), the environment the command was run in, the waits, and the read of a process's environment in `/proc`. */
export type RestartCheckSeams = Readonly<{
  exec?: ExecAsync;
  env?: NodeJS.ProcessEnv;
  wait?: (ms: number) => Promise<void>;
  readEnviron?: (pid: number) => string;
}>;

/** The scratch herdr of one run of the command: where it lives, what it is called, and how its programs are run. */
export type Scratch = Readonly<{
  tmp: string;
  session: string;
  unit: string;
  herdrPath: string;
  standIn: string;
  env: Readonly<Record<string, string>>;
  withoutEnv: readonly string[];
  exec: ExecAsync;
  wait: (ms: number) => Promise<void>;
  readEnviron: RestartCheckSeams["readEnviron"];
}>;

/** What ended the check before it could observe the pass. Its message is said as it is. */
export class CheckFailed extends Error {}

/** The most bytes of a Unix socket's path Linux takes. */
const SOCKET_PATH_MAX = 107;
/** How many looks, one {@link LOOK_MS} apart, herdr and the stand-ins are given to be there. */
const LOOKS = 60;
export const LOOK_MS = 1_000;
/** After how long systemd ends the scratch unit itself, when nothing stopped it. */
const UNIT_LIMIT_SECONDS = 600;
/** The line a stand-in prints each time it starts, before the number of that start. It tells a restored screen from one still empty. */
export const STARTED = "stand-in start";

/** The stand-in program: it counts its start in its run's folder, shows an interrupted session's screen in one write, and keeps what it is sent. */
export const STAND_IN = `#!/bin/sh
echo start >> starts.txt
printf '${STARTED} %s\\n⎿  Interrupted · What should Claude do instead?\\n\\n> ' "$(($(wc -l < starts.txt)))"
while IFS= read -r line; do printf '%s\\n' "$line" >> prompts.txt; done
`;

/** The herdr program `herdrPath`, as a scratch herdr of its own in a new temporary directory, its programs run as `seams` says. */
export function scratchIn(herdrPath: string, seams: RestartCheckSeams): Scratch {
  const host = seams.env ?? process.env;
  const session = `restart-check-${randomBytes(2).toString("hex")}`;
  const tmp = mkdtempSync(join(temporaryRoot(session), "aohrc-"));
  return {
    tmp, session, herdrPath, ...runnersOf(seams),
    unit: `agent-org-herdr-check-${process.pid}-${randomBytes(3).toString("hex")}`,
    standIn: join(tmp, "bin", "claude"),
    env: scratchEnvironment(tmp, host.PATH ?? ""),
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
const runnersOf = (seams: RestartCheckSeams): Pick<Scratch, "exec" | "wait" | "readEnviron"> => ({
  exec: seams.exec ?? realExecAsync,
  wait: seams.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms))),
  readEnviron: seams.readEnviron,
});

/** The environment of the scratch herdr and its panes: every folder under `tmp`, and the stand-ins first on `hostPath`. */
function scratchEnvironment(tmp: string, hostPath: string): Record<string, string> {
  const home = join(tmp, "h");
  return {
    HOME: home, XDG_CONFIG_HOME: join(tmp, "c"), XDG_DATA_HOME: join(home, "data"), XDG_STATE_HOME: join(home, "state"), XDG_CACHE_HOME: join(home, "cache"),
    TMPDIR: tmp, SHELL: "/bin/sh", PATH: `${join(tmp, "bin")}:${hostPath}`,
  };
}

/** Writes the stand-in program of `scratch` and its herdr's config, which asks nothing of the network. */
export function prepare(scratch: Scratch): void {
  const config = join(scratch.env.XDG_CONFIG_HOME, "herdr");
  for (const dir of [join(scratch.tmp, "bin"), scratch.env.HOME, config]) mkdirSync(dir, { recursive: true });
  writeFileSync(scratch.standIn, STAND_IN);
  chmodSync(scratch.standIn, 0o755);
  writeFileSync(join(config, "config.toml"), "onboarding = false\n[update]\nversion_check = false\nmanifest_check = false\n");
}

/** Starts the server of `scratch` in a transient unit of its own. @returns why systemd would not, or null */
export async function startUnit(scratch: Scratch): Promise<string | null> {
  const { unit, env, herdrPath, session } = scratch;
  const answer = await runProgram(scratch, "systemd-run", [
    "--user", `--unit=${unit}`, "--collect", "--property=KillMode=control-group", `--property=RuntimeMaxSec=${UNIT_LIMIT_SECONDS}`,
    ...Object.entries(env).map(([name, value]) => `--setenv=${name}=${value}`),
    herdrPath, "--session", session, "server",
  ]);
  return answer.status === 0 ? null : reasonOf(answer);
}

/** Runs `program` with `args` through the programs of `scratch`, in this process's environment: `systemd-run`, `systemctl` and `tailscale`. */
export const runProgram = (scratch: Scratch, program: string, args: readonly string[]): Promise<ExecResult> => scratch.exec(program, args, { timeoutMs: HERDR_CALL_MS });

/** The first line a program that failed said, or its exit status when it said nothing, from its `answer`. */
export const reasonOf = (answer: ExecResult): string => answer.stderr.trim().split("\n")[0] || `exit ${answer.status}`;

/** Restarts the scratch unit of `scratch`, and no other. */
export async function restartUnit(scratch: Scratch): Promise<void> {
  const answer = await runProgram(scratch, "systemctl", ["--user", "restart", scratch.unit]);
  if (answer.status !== 0) throw new CheckFailed(`the scratch herdr was not restarted: ${reasonOf(answer)}`);
}

/** Stops the scratch unit of `scratch`. @returns why it would not stop, or nothing */
export async function stopUnit(scratch: Scratch): Promise<string> {
  const answer = await runProgram(scratch, "systemctl", ["--user", "stop", scratch.unit]);
  return answer.status === 0 ? "" : reasonOf(answer);
}

/** When the herdr of the unit of `scratch` last started, read as the board reads `agent-org-herdr.service`'s. */
export async function unitStart(scratch: Scratch): Promise<string | null> {
  const answer = await runProgram(scratch, "systemctl", ["--user", "show", scratch.unit, "-p", "ExecMainStartTimestampMonotonic", "--value"]);
  const started = answer.status === 0 ? answer.stdout.trim() : "";
  return started === "" || started === "0" ? null : started;
}

/** Runs the herdr of `scratch` with `args`, in its environment and with none of this process's `HERDR_*` variables. */
const runHerdr = (scratch: Scratch, args: readonly string[]): Promise<ExecResult> =>
  scratch.exec(scratch.herdrPath, ["--session", scratch.session, ...args], { timeoutMs: HERDR_CALL_MS, env: scratch.env, withoutEnv: scratch.withoutEnv });

/** What the herdr of `scratch` answers the call `args` of the check's own. A refusal ends the check. */
export async function asked(scratch: Scratch, args: readonly string[]): Promise<string> {
  const answer = await runHerdr(scratch, args);
  if (answer.status !== 0) throw new CheckFailed(`herdr refused ${args.slice(0, 2).join(" ")}: ${reasonOf(answer)}`);
  return answer.stdout;
}

/** Waits for the herdr of `scratch` to answer a listing, or fails saying `when` it did not. Asked without the refusal said, as a server that is starting refuses. */
export async function awaitAnswer(scratch: Scratch, when: string): Promise<void> {
  const answered = await lookFor(scratch, async () => await refusalFrom(scratch, ["agent", "list"]) === "");
  if (!answered) throw new CheckFailed(`the scratch herdr did not answer ${when}`);
}

/** Why the herdr of `scratch` refused `args`, or nothing when it took them. */
export async function refusalFrom(scratch: Scratch, args: readonly string[]): Promise<string> {
  const answer = await runHerdr(scratch, args);
  return answer.status === 0 ? "" : reasonOf(answer);
}

/** The herdr of `scratch` as the pool calls it: the arguments name the session already, and a refusal is thrown with herdr's own reason. */
export const poolHerdr = (scratch: Scratch): HerdrAsync => async (args, timeoutMs) =>
  herdrAnswer(args, await scratch.exec(scratch.herdrPath, args, { timeoutMs, env: scratch.env, withoutEnv: scratch.withoutEnv }));

/** Looks until `ready`, at most {@link LOOKS} times, waiting as `scratch` does. @returns whether it became ready */
export async function lookFor(scratch: Scratch, ready: () => Promise<boolean> | boolean): Promise<boolean> {
  for (let look = 0; look < LOOKS; look += 1) {
    if (await ready()) return true;
    await scratch.wait(LOOK_MS);
  }
  return false;
}
