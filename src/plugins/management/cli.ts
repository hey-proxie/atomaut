// @ts-check

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { attempt, messageOf } from "../../lib/attempt.ts";
import { resolveProviders } from "../../ticket-mode/providers/providers.ts";
import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import { TicketSettingsRefusalError } from "../../ticket-mode/settings/settings-refusal.ts";
import type { Change } from "../../ticket-mode/settings-view/settings-edit.types.ts";
import type { Catalog } from "../manifest.types.ts";
import type { ChangeInput, Invocation, PluginCliDependencies } from "./cli.types.ts";
import { writePlan } from "./cli/plan-write.ts";
import { configLines, planConfig, planDisable, planEnable, planInstall, planUninstall } from "./manage.ts";
import type { Plan, PlanContext, PlanMaker } from "./manage.types.ts";
import { PluginCommandRefusalError } from "./manage/refusal.ts";
import { messagingStateOf } from "./messaging-state.ts";
import { formatList, viewConcerns } from "./view.ts";

const OK = 0;
const REFUSED = 1;
const USAGE = 2;

const USAGE_TEXT = [
  "usage: atomaut plugin list",
  "       atomaut plugin install <name> [--set key=value ...] [--replace]",
  "       atomaut plugin enable <name>",
  "       atomaut plugin disable <name>",
  "       atomaut plugin uninstall <name>",
  "       atomaut plugin config <name> [key ...] [key=value ...] [--unset key ...] [--confirm]",
].join("\n");

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const OPTIONS = { set: { type: "string", multiple: true }, unset: { type: "string", multiple: true }, replace: { type: "boolean" }, confirm: { type: "boolean" } } as const;
const COMMANDS = new Set(["list", "install", "enable", "disable", "uninstall", "config"]);

/**
 * The keys a `--confirm` names: every key the plan changes, so a dangerous one is confirmed by name. Without it, none.
 * @param plan the plan whose changes are confirmed
 * @param call the command as it was given
 */
const confirmedBy = (plan: Plan, call: Invocation): readonly string[] => (call.confirm ? plan.changes.map(({ key }: Change) => key) : []);

/**
 * One command: `argv` is what follows `atomaut plugin`. Answers the exit status: 0, 1 for a refusal, 2 for a command that is not one.
 * @param argv the words after `atomaut plugin`
 * @param dependencies the host file, catalog and output the command uses
 */
export async function runPlugin(argv: readonly string[], dependencies: PluginCliDependencies): Promise<number> {
  const parsed = attempt(() => parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true }));
  if (!parsed.ok) return sayUsage(messageOf(parsed.error), dependencies);
  const [command, name = "", ...rest] = parsed.value.positionals;
  const { values } = parsed.value;
  const problem = usageProblem(command, name === "" ? undefined : name);
  if (problem !== null) return sayUsage(problem, dependencies);
  const call: Invocation = { name, rest, sets: values.set ?? [], unsets: values.unset ?? [], replace: values.replace === true, confirm: values.confirm === true };
  return runOrRefuse(command, call, dependencies);
}

/**
 * Says on `dependencies` the `problem` with the words of a command, and how the command is used.
 * @param problem the problem the command has
 * @param dependencies the host file, catalog and output the command uses
 */
function sayUsage(problem: string, dependencies: PluginCliDependencies): number {
  dependencies.error(`atomaut plugin: ${problem}\n${USAGE_TEXT}`);
  return USAGE;
}

/**
 * Runs `command`, which is one, as `call` gives it: answers OK, or REFUSED once `dependencies` has said why.
 * @param command the command, which is one
 * @param call the invocation the command is given
 * @param dependencies the host file, catalog and output the command uses
 */
async function runOrRefuse(command: string, call: Invocation, dependencies: PluginCliDependencies): Promise<number> {
  try {
    await runCommand(command, call, dependencies);
    return OK;
  } catch (error) {
    return sayRefusal(error, dependencies);
  }
}

/**
 * Says on `dependencies` why a command was refused. Rethrows an `error` that is not a refusal.
 * @param error the error the command threw
 * @param dependencies the host file, catalog and output the command uses
 */
function sayRefusal(error: unknown, dependencies: PluginCliDependencies): number {
  if (!(error instanceof PluginCommandRefusalError)) throw error;
  dependencies.error(`atomaut plugin: ${error.message}`);
  return REFUSED;
}

async function runCommand(command: string, call: Invocation, dependencies: PluginCliDependencies): Promise<void> {
  const context = await planContextOf(dependencies);
  if (command === "list") dependencies.log(formatList(viewConcerns(context.providers, dependencies.catalog, context.messaging), dependencies.catalog));
  else if (command === "config") await configure(call, context, dependencies);
  else await change({ command, call, context, deps: dependencies });
}

/**
 * Plans a command that changes the host file, and writes it.
 * @param options what the change is made with
 * @param options.command the command that changes the host file
 * @param options.call the command as it was given
 * @param options.context what the plan functions read
 * @param options.deps the host file, catalog and output the command uses
 */
async function change({ command, call, context, deps: dependencies }: ChangeInput): Promise<void> {
  const plans: Readonly<Record<string, PlanMaker>> = {
    install: () => planInstall(call.name, { sets: call.sets, replace: call.replace }, context),
    enable: () => planEnable(call.name, context),
    disable: () => planDisable(call.name, context),
    uninstall: () => planUninstall(call.name, context),
  };
  const plan = plans[command]();
  await writePlan(plan, dependencies, { confirmed: confirmedBy(plan, call) });
}

/**
 * `config <name>` with only keys shows them; with `key=value` or `--unset` it changes them.
 * A secret is never printed: a setting that names a key file shows its path, and no file is read.
 * @param call the command as it was given
 * @param context what the plan functions read
 * @param dependencies the host file, catalog and output the command uses
 */
async function configure(call: Invocation, context: PlanContext, dependencies: PluginCliDependencies): Promise<void> {
  const sets = [...call.sets, ...call.rest.filter((item) => item.includes("="))];
  if (sets.length === 0 && call.unsets.length === 0) {
    for (const line of configLines(call.name, call.rest, context)) dependencies.log(line);
    return;
  }
  const plan = planConfig(call.name, { sets, unsets: call.unsets }, context);
  await writePlan(plan, dependencies, { confirmed: confirmedBy(plan, call) });
}

/**
 * What is wrong with the words of the command, or null: no command, a command that is not one, or one that needs a plugin's name and has none.
 * @param command the first word of the command, if any
 * @param name the plugin's name, if the command gave one
 */
function usageProblem(command: string | undefined, name: string | undefined): string | null {
  if (command === undefined) return "no command given";
  if (!COMMANDS.has(command)) return `\`${command}\` is not a command`;
  return command !== "list" && name === undefined ? `\`${command}\` needs a plugin name` : null;
}

/**
 * What the plan functions read: the providers the host file resolves to, the catalog, and what the project says of messaging. A host file the reader refuses is a command refusal.
 * @param dependencies the host file, catalog and project the context is read from
 */
export async function planContextOf(dependencies: Pick<PluginCliDependencies, "hostPath" | "catalog" | "projectPath">): Promise<PlanContext> {
  const host = readHost(dependencies.hostPath);
  return { providers: providersOf(host, dependencies.catalog), catalog: dependencies.catalog, messaging: await messagingStateOf(host, dependencies.projectPath) };
}

function readHost(path: string): Record<string, unknown> {
  const text = attempt(() => readFileSync(path, "utf8"));
  if (!text.ok) throw new PluginCommandRefusalError(`the host file ${path} cannot be read`);
  const parsed = attempt((): unknown => JSON.parse(text.value));
  if (parsed.ok && isObject(parsed.value)) return parsed.value;
  throw new PluginCommandRefusalError(`the host file ${path} is not a JSON object`);
}

/**
 * The providers the reader makes of the host file, refused by its own words when it refuses the file.
 * @param host the host file, as a JSON object
 * @param catalog the plugins the host file may name
 */
function providersOf(host: Record<string, unknown>, catalog: Catalog): Providers {
  try {
    return resolveProviders(host, catalog);
  } catch (error) {
    if (error instanceof TicketSettingsRefusalError) throw new PluginCommandRefusalError(`the host file is refused, so no plugin can be changed: ${error.message}`);
    throw error;
  }
}
