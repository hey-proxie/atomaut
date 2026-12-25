// @ts-check
/**
 * A Mac that answers the herdr move from memory: launchctl, herdr and `ps` are one recording `run`, and nothing is spawned (A11-225, HEY-20).
 *
 * Shipped, and not a test file, so `atomaut herdr-move:transcript` can drive the real `start herdr --move` through it on a host that is not a Mac, and `herdr-move.test.ts` asserts each step through it.
 * It writes nothing outside its own file map, except the log folder `installLaunchd` makes with a real `mkdirSync` under `home`: the caller gives it a `home` it owns.
 */
import { join } from "node:path";
import { COMMANDS } from "../../commands.ts";
import type { MoveDependencies } from "./herdr-move.ts";
import type { HerdrPlace } from "./herdr-place.ts";
import { unitFor, type Run, type RunResult, type ServiceDeps } from "../service.ts";

export const IN_UNIT = { kind: "unit", where: "process group of io.github.atomaut.herdr" } as const satisfies HerdrPlace;

export const done = (stdout = ""): RunResult => ({ status: 0, stdout, stderr: "" });

export type MacStandIn = Readonly<{
  /** A directory the caller owns: the stand-in's HOME, which holds the unit's log folder. */
  home: string;
  /** Where the server runs when the move starts. */
  from: HerdrPlace;
  /** Where it runs once launchd has bootstrapped the unit: `IN_UNIT`, or `none` for a unit whose server never comes up. */
  afterStart?: HerdrPlace;
  /** Answers that replace the stand-in's own, by the command's first words (`launchctl bootstrap`). */
  answers?: Record<string, RunResult>;
  /** Starts the unit in place of `startService`: a promise that never settles shows the move's time-out. */
  start?: MoveDependencies["start"];
}>;

const LAUNCHD_STARTS = new Set(["bootstrap", "kickstart"]);

/**
 * A Mac: launchd, `herdr` and `ps` answer through one `run`, and the server's place moves as the commands run: `server stop` ends it, and a `bootstrap` or `kickstart` of the unit starts one.
 * @param options where the server runs, what launchd does to it, and the `home` the stand-in is given
 */
export function macStandIn(options: MacStandIn) {
  const { home, from, start } = options;
  const files = new Map<string, string>([[join(home, ".atomaut", "host.json"), JSON.stringify({ tickets: { herdrSession: "work" } })], ["/opt/bin/herdr", ""], ["/opt/bin/bun", ""]]);
  const { run, calls, placeOf } = recordingRun(from, options);
  const services = servicesOf(home, files, run);
  const deps: MoveDependencies = { services, liveRuns: () => 0, placeOf, wait: async () => undefined, ...(start === undefined ? {} : { start }) };
  return { deps, services, calls, files, unit: unitFor("herdr", services) };
}

/**
 * A `run` that records each call in `calls` and answers it, and a `placeOf` that follows the commands: `server stop` ends the server, and launchd starting the unit brings it up where `afterStart` says.
 * @param from where the server runs before any command
 * @param options its `afterStart` and `answers`
 */
function recordingRun(from: HerdrPlace, options: MacStandIn) {
  const calls: string[] = [];
  let current = from;
  const run: Run = (file, args) => {
    const answer = answerFor(options.answers ?? {}, recorded(calls, [file, ...args]));
    if (answer) return answer;
    current = placeAfter({ file, args }, current, options.afterStart ?? IN_UNIT);
    return file === "launchctl" && args[0] === "print" ? { status: 113, stdout: "", stderr: "Could not find service" } : done();
  };
  return { run, calls, placeOf: () => current };
}

/** The `call` (a program and its arguments) as one line, added to `calls`. */
function recorded(calls: string[], call: string[]): string {
  calls.push(call.join(" "));
  return calls[calls.length - 1];
}

/** The answer `answers` gives the `call` line by its first words, or undefined when it gives none. */
function answerFor(answers: Record<string, RunResult>, call: string): RunResult | undefined {
  return Object.entries(answers).find(([prefix]) => call.startsWith(prefix))?.[1];
}

/**
 * Where the server runs after `command` ran.
 * @param command the program and its arguments
 * @param command.file the program
 * @param command.args its arguments
 * @param current where the server ran before it
 * @param afterStart where launchd's start of the unit leaves it
 */
function placeAfter({ file, args }: Readonly<{ file: string; args: readonly string[] }>, current: HerdrPlace, afterStart: HerdrPlace): HerdrPlace {
  if (file === "herdr" && args.includes("stop")) return { kind: "none" };
  return file === "launchctl" && LAUNCHD_STARTS.has(args[0]) ? afterStart : current;
}

/**
 * The machine's seams for a Mac under `home`: a file map in memory, and `run` for every program.
 * @param home the Mac's HOME
 * @param files what the Mac's disk holds, which `write` adds to
 * @param run what answers every program
 */
function servicesOf(home: string, files: Map<string, string>, run: Run): ServiceDeps {
  return {
    platform: "darwin", env: { PATH: "/opt/bin:/usr/bin" }, home, uid: 501, node: "/opt/node/bin/node", toolRoot: join(home, ".atomaut", "tool", "current"), commands: COMMANDS, user: "alice",
    exists: (path) => files.has(path), read: (path) => files.get(path) ?? null, write: (path, text) => { files.set(path, text); }, run,
  };
}
