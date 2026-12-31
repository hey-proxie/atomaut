// @ts-check
/** `atomaut start|stop|status` for one service: the command line read, the action run, and what it says. */

import { basename } from "node:path";
import { parseArgs } from "node:util";

import { defaultMoveDependencies, startHerdr } from "../herdr/herdr-move.ts";
import type { Cli, HerdrStart, MainOptions } from "../service.types.ts";
import type { ServiceDependencies, ServiceState } from "./index.types.ts";
import { REFUSED_EXIT } from "./refused-exit.ts";
import { ServiceRefusalError } from "./service-refusal.ts";
import { hasOldUnit, ioWeightWarning, serviceName, serviceState, unitProblem } from "./service-state.ts";
import { type ServiceName } from "./service-types.ts";
import { unitFor } from "./unit-files.ts";
import { startService, stopService } from "./unit-install.ts";

const STATE_WORDS: Readonly<Record<ServiceState, string>> = { "not-registered": "not registered", stopped: "stopped", running: "running" };
/** `status`'s exit code when the service does not run, as an init script's `status` answers. */
const NOT_RUNNING = 3;

/**
 * `atomaut start|stop|status [herdr|instance|ui|terminal|auto-update]`, and `start herdr --move`.
 * @param argv the arguments after the program name
 * @param dependencies the machine
 * @param options the lines' writer and a test's seams for the move of herdr
 * @param options.out where the lines go
 * @param options.moveDeps a test's seams for the move of herdr
 * @returns the exit code
 */
export async function main(argv: string[], dependencies: ServiceDependencies, { out = console, moveDeps }: MainOptions = {}): Promise<number> {
  try {
    return await runAction(argv, { deps: dependencies, out, moveDeps });
  } catch (error) {
    out.error(`atomaut: ${(error as Error).message}`);
    return REFUSED_EXIT;
  }
}

/** Runs the action `argv` names with `cli`. @returns the exit code */
async function runAction(argv: string[], cli: Cli): Promise<number> {
  const { action, name, move } = commandLineOf(argv);
  if (action === "start" && name === "herdr") return startHerdrService({ move }, cli);
  if (action === "start") return startAndReport(name, cli);
  if (action === "stop") return stopAndReport(name, cli);
  if (action === "status") return reportStatus(name, cli);
  throw new ServiceRefusalError(`\`${action ?? ""}\` is not start, stop or status`);
}

/** The action, the service and `--move` that `argv` gives. REFUSES a second service, an unknown one, and `--move` on anything but `start herdr`. */
function commandLineOf(argv: string[]) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { move: { type: "boolean", default: false } } });
  const [action, word, ...extra] = positionals;
  if (extra.length > 0) throw new ServiceRefusalError(`one service at a time, and \`${extra.join(" ")}\` is extra`);
  const name = serviceName(word);
  if (values.move && !(action === "start" && name === "herdr")) throw new ServiceRefusalError("--move is for `atomaut start herdr`, which moves a herdr server that runs outside its unit");
  return { action, name, move: values.move };
}

/**
 * `start herdr` has its own path, over `deps`, saying to `out`: a server outside the unit is refused unless `move`, and a start never restarts the one in the unit. `moveDeps` are a test's.
 * With `--move`, the result line is said by `startHerdr` after its four steps, so nothing more is printed here.
 * @param dependencies the machine's seams
 * @param dependencies.move whether the herdr service is moved as well as started
 */
async function startHerdrService({ move }: HerdrStart, { deps: dependencies, out, moveDeps }: Cli): Promise<number> {
  const started = await startHerdr({ move }, moveDeps ?? defaultMoveDependencies(dependencies), (line) => out.log(line));
  if (!move) out.log(`started the herdr service (${started.manager} ${started.id}), logging to ${started.log ?? "`journalctl --user -u atomaut-herdr`"}`);
  for (const line of ioWeightWarning(dependencies)) out.error(`atomaut: ${line}`);
  return 0;
}

async function startAndReport(name: ServiceName, { deps: dependencies, out }: Cli): Promise<number> {
  const unit = await startService(name, dependencies);
  const journal = unit.companion === null ? unit.id : basename(unit.companion.path);
  const where = unit.address === null ? "" : `, served at ${unit.address}`;
  out.log(`started the ${name} service (${unit.manager} ${unit.id})${where}${unit.log ? `, logging to ${unit.log}` : `, logging to \`journalctl --user -u ${journal}\``}`);
  if (name === "instance") for (const line of ioWeightWarning(dependencies)) out.error(`atomaut: ${line}`);
  return 0;
}

async function stopAndReport(name: ServiceName, { deps: dependencies, out }: Cli): Promise<number> {
  const isMarkedOnly = !dependencies.exists(unitFor(name, dependencies).path) && !hasOldUnit(name, dependencies);
  await stopService(name, dependencies);
  if (isMarkedOnly) {
    out.log(`the ${name} service is not registered; it is marked as off on purpose until \`atomaut start ${name}\``);
    return 0;
  }
  const panes = name === "herdr" ? "; every pane and agent it held ended" : "";
  out.log(`stopped the ${name} service${panes}; it will not start at login until \`atomaut start ${name}\``);
  return 0;
}

function reportStatus(name: ServiceName, { deps: dependencies, out }: Cli): number {
  const state = serviceState(name, dependencies);
  const unit = unitFor(name, dependencies);
  const problem = unitProblem(name, dependencies);
  out.log(`${name}: ${STATE_WORDS[state]} (${unit.manager} ${unit.id})${problem === null ? "" : `. ${problem}. \`atomaut start ${name}\` writes the unit again`}`);
  return state === "running" ? 0 : NOT_RUNNING;
}
