/**
 * Imports nothing from the project-config chain, on purpose: listing the commands and refusing an unknown one must work in a directory that holds no project. Only the program that runs reads the declaration, and it refuses by name when there is none.
 */
import { spawn } from "node:child_process";
import { constants, homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { InvocationPlan, PlanTables, ProgramEnvironmentOptions } from "../bin.types.ts";
import { COMMANDS, DESCRIPTIONS, FIXED_ARGS, fixedArgumentsBefore, MODES } from "../commands.ts";
import { hostGhConfigDirectory } from "../install/github-account/gh-config-directory.ts";
import { hostFilePath, readOrNull } from "../install/paths.ts";
import { launchdExit, REFUSED_EXIT, withoutRefusedExit } from "../install/service/refused-exit.ts";
import { guardCopy, type Guarded, isGuarded } from "../install/shell-command/command-guard.ts";
import { shellContext } from "../install/shell-command/shell-command/context.ts";
import { compareWithInstalled } from "../install/tool-copy/tool-copy.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { messagingStateDirectory } from "../messaging/ledger/ledger-path.ts";

const SIGNAL_EXIT_BASE = 128;
const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
const FORWARDED_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * Runs `atomaut` with `argv`. Under launchd a refusal exits 0, because this is the process a tool daemon's plist runs, so the rule of `install/service/refused-exit.ts` is applied here once for every daemon.
 * @param argv what follows `atomaut`
 */
export async function main(argv: readonly string[]) {
  const { code, line } = launchdExit(argv[0] ?? "", await runCommand(argv), process.env);
  if (line !== null) console.error(line);
  process.exitCode = code;
}

/**
 * Runs what `argv` names, or says why not. Only `update`, `host:install` and `start` compare this copy with the installed tool and refuse an older copy; other commands never compare, so they start as fast as before.
 * @param argv what follows `atomaut`
 * @returns the exit code before launchd's rule
 */
async function runCommand(argv: readonly string[]): Promise<number> {
  if (argv[0] === "--help") {
    console.log(`usage: atomaut <command> [arguments]. Commands:\n${commandList(Object.keys(COMMANDS))}`);
    return 0;
  }
  const plan = isGuarded(argv[0] ?? "") ? planGuardedInvocation(argv, realGuard()) : planInvocation(argv);
  if ("refusal" in plan) {
    console.error(plan.refusal);
    return REFUSED_EXIT;
  }
  return runProgram(plan.run.program, plan.run.args, programEnvironment(argv[0] ?? "", process.env, { hostFile: () => hostFilePath(process.env, homedir()), ghConfigDir: (host) => hostGhConfigDirectory(readOrNull(host)), stateDir: () => messagingStateDirectory(homedir(), process.env) }));
}

/**
 * Runs the program as a child process, not an import: each program decides whether it is being run by comparing its own URL with `process.argv[1]`, so an import would load each one and run none. A child keeps argv, the exit code, stdio and a signal that ends it.
 * @param program the program's file to run
 * @param commandArguments the arguments the program receives
 * @param environment the environment the program runs with
 * @returns the program's exit code, 128 + n for a signal n
 */
function runProgram(program: string, commandArguments: string[], environment: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [program, ...commandArguments], { stdio: "inherit", env: environment });
    for (const signal of FORWARDED_SIGNALS) process.on(signal, () => child.kill(signal));
    child.on("error", fail);
    child.on("close", (code, signal) => done(code ?? SIGNAL_EXIT_BASE + (signal ? constants.signals[signal as NodeJS.Signals] : 0)));
  });
}

/**
 * The environment `name`'s program runs with: the caller's without the variable `bin.ts` acts on, and for a `ticket:*` command or `state:path` with no `ATOMAUT_HOST`, that variable set
 * to the host file `hostFile` resolves; a `ticket:*` command with no `GH_CONFIG_DIR` also gets the `gh` account `ghConfigDir` reads from that host file. Only those two get the host file, because every other program resolves a project from `ATOMAUT_HOST`, and setting it there would change which project it serves. PURE over its arguments.
 * @param name the command the caller ran
 * @param environment the caller's environment
 * `voice:enrol` alone gets `ATOMAUT_STATE_DIR`: its program is a plugin's, which may not read a host file.
 * @param options the host file, the `gh` account folder reader and the state directory's
 * @param options.hostFile returns the host file's path, used when `ATOMAUT_HOST` is unset
 * @param options.stateDir returns the state directory the messaging files are under
 * @param options.ghConfigDir returns the workers' `gh` account folder that the host file at a path declares, or null
 */
export function programEnvironment(name: string, environment: NodeJS.ProcessEnv, options: ProgramEnvironmentOptions): NodeJS.ProcessEnv {
  const { hostFile, ghConfigDir: ghConfigDirectory = () => null, stateDir: stateDirectory } = options;
  const inherited = withoutRefusedExit(environment);
  if (name === "voice:enrol" && stateDirectory !== undefined) return { ...inherited, ATOMAUT_STATE_DIR: stateDirectory() };
  const isReadsGitHub = name.startsWith("ticket:");
  if (!isReadsGitHub && name !== "state:path") return inherited;
  const host = (environment.ATOMAUT_HOST ?? "") === "" ? hostFile() : environment.ATOMAUT_HOST as string;
  const gh = isReadsGitHub && (environment.GH_CONFIG_DIR ?? "") === "" ? ghConfigDirectory(host) : null;
  return { ...inherited, ATOMAUT_HOST: host, ...(gh !== null && { GH_CONFIG_DIR: gh }) };
}

/** This copy, the installed tool's folder and the `atomaut` shim's folder, as the guard compares them; read only for a command the guard covers. */
function realGuard(): Omit<Guarded, "command" | "argv"> {
  const hostFile = readOrNull(hostFilePath(process.env, homedir(), readOrNull));
  const context = shellContext(process.env, homedir(), hostFile);
  return { copyRoot: dirname(SRC), tool: context.tool, binDir: context.binDir, compare: (copyRoot) => compareWithInstalled(copyRoot, { tool: context.tool }) };
}

/**
 * What `atomaut <argv>` should do: run a program, or refuse. PURE, so a test drives every refusal with an array.
 * @param argv what follows `atomaut`
 * @param options the tables to plan with, by default the ones from `commands.ts`
 * @param options.commands each command's program file, by command name
 * @param options.fixedArgs the arguments the table supplies before the caller's, by command name
 * @param options.modes the words that, given first, take the place of those arguments, by command name
 */
export function planInvocation(argv: readonly string[], { commands = COMMANDS, fixedArgs: fixedArguments = FIXED_ARGS, modes = MODES }: PlanTables = {}): InvocationPlan {
  const [name, ...rest] = argv;
  const list = commandList(Object.keys(commands));
  if (name === undefined) return { refusal: `atomaut: no command given, and there is no default one. Commands:\n${list}` };
  const file = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (file === undefined) return { refusal: `atomaut: \`${name}\` is not a command. Commands:\n${list}` };
  const fixed = fixedArgumentsBefore(rest[0], fixedArguments[name], modes[name]);
  return { run: { program: join(SRC, file), args: [...fixed, ...withoutRepeatedFixed(rest, fixed)] } };
}

/**
 * The commands by name, one on each line with what it does.
 * @param names the commands to list
 */
function commandList(names: readonly string[]): string {
  const width = Math.max(...names.map((name) => name.length));
  return names.toSorted(compareCodeUnits).map((name) => `  ${name.padEnd(width)}  ${DESCRIPTIONS[name] ?? ""}`.trimEnd()).join("\n");
}

/**
 * A caller who repeats the fixed arguments exactly, leading, gets one copy, so both spellings of the command mean the same.
 * @param rest the caller's arguments
 * @param fixed the table's arguments for this command
 */
function withoutRepeatedFixed(rest: readonly string[], fixed: readonly string[]): readonly string[] {
  const isRepeated = fixed.length > 0 && fixed.every((argument, i) => rest[i] === argument);
  return isRepeated ? rest.slice(fixed.length) : rest;
}

/**
 * `planInvocation`, then the guard of the three commands that change the install: a refusal when this copy is older than the installed tool, else the plan with the override flag removed.
 * PURE over `guard.compare`, so a test drives it with a comparison and spawns nothing.
 * @param argv what follows `atomaut`
 * @param guard this copy's root and folders, and `compare`, which says whether this copy is older than the installed tool
 */
export function planGuardedInvocation(argv: readonly string[], guard: Omit<Guarded, "command" | "argv">): ReturnType<typeof planInvocation> {
  const plan = planInvocation(argv);
  if ("refusal" in plan) return plan;
  const guarded = guardCopy({ ...guard, command: argv[0] as string, argv });
  return "refusal" in guarded ? guarded : planInvocation(guarded.run);
}
