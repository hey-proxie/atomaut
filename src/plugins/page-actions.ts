// @ts-check
import type { PluginCliDependencies } from "./cli.types.ts";
import { planContextOf, writePlan } from "./cli.ts";
import { planDisable, planEnable, planInstallOrSwitch, PluginCommandRefusal, planUninstall, replacementOf } from "./manage.ts";
import type { GivenSettings, Plan, PlanContext } from "./manage.types.ts";
import { pluginNamed } from "./registry.ts";

export const PAGE_ACTIONS = ["install", "enable", "disable", "uninstall"] as const;
export type PageAction = (typeof PAGE_ACTIONS)[number];

/**
 * What a request to act on a plugin asks: the action, the plugin, the `base` of the file it changes as the page last read it, and the confirmation of the actions that need one. `settings` is
 * what an install was given for the settings its manifest asks at install (`atInstall`, HEY-239), trimmed, or undefined when the request carried none. The page asks the person to confirm a
 * replacing install first, and the request that names the replaced plugin carries that confirmation as `confirmed`.
 */
export type ActionRequest = Readonly<{ action: PageAction; name: string; base: string; confirmed: boolean; settings?: GivenSettings }>;

/** What a request did: the sentence that says it, when it is in force, and the file the save kept (null when nothing was changed, so nothing was saved). */
export type ActionDone = Readonly<{ said: string; changed: boolean; inForce: readonly string[]; backup: string | null }>;

/**
 * What each action plans. The page's Install differs from the CLI's in one way: a plugin that takes a block another plugin holds replaces it through the switch (`enable`), which keeps the settings both declare, where `install --replace` drops them.
 */
const PLANS: Readonly<Record<PageAction, (name: string, context: PlanContext, given: GivenSettings) => Plan>> = {
  install: planInstallOrSwitch, enable: (name, context) => planEnable(name, context), disable: planDisable, uninstall: planUninstall,
};

/**
 * The request a body makes, or the refusal that names what is wrong with it.
 * @param body the request's JSON body, as parsed
 */
export function actionRequestOf(body: Readonly<Record<string, unknown>>): ActionRequest {
  const { action, name, base, confirmed, settings } = body;
  if (typeof action !== "string" || !(PAGE_ACTIONS as readonly string[]).includes(action)) throw new PluginCommandRefusal(`action must be one of ${PAGE_ACTIONS.join(", ")}`);
  if (typeof name !== "string" || name === "") throw new PluginCommandRefusal("name must be the plugin's name");
  if (typeof base !== "string" || base === "") throw new PluginCommandRefusal("base must be the hash of the file as you read it: read the plugins again");
  return { action: action as PageAction, name, base, confirmed: confirmed === true, ...(settings === undefined ? {} : { settings: givenOf(settings) }) };
}

/**
 * The settings a request carries, `settings`: a map of setting name to text, each value trimmed. Anything else is refused by name.
 * @param settings the value the request sent as `settings`, of any shape
 */
function givenOf(settings: unknown): GivenSettings {
  const isMap = typeof settings === "object" && settings !== null && !Array.isArray(settings);
  const entries = isMap ? Object.entries(settings) : [];
  if (!isMap || !entries.every(([, value]) => typeof value === "string")) throw new PluginCommandRefusal("settings must be a map of setting name to text");
  return Object.fromEntries(entries.map(([name, value]) => [name, (value as string).trim()]));
}

/**
 * Does what the request asks. REFUSES, with the CLI's sentence and nothing written, what the CLI refuses, an action not confirmed that needs it, and a file that changed since the page read it.
 * The page's writes are the CLI's plans, written through the one writer, so the readers' verdict, the person's layout, the backup, the release of the plugin a change leaves and the `base` check all hold.
 * @param request the action asked, with the plugin, the base and the confirmation
 * @param deps the CLI's seams the plan is made and written with
 */
export async function runAction(request: ActionRequest, deps: PluginCliDependencies): Promise<ActionDone> {
  const context = await planContextOf(deps);
  refuseUnlessGiven(request, context);
  const plan = PLANS[request.action](request.name, context, request.settings ?? {});
  if (plan.changes.length > 0 && !request.confirmed && needsConfirmation(request, context)) {
    throw new PluginCommandRefusal(`${request.action} ${request.name} needs the person's confirmation first: ask again with it`);
  }
  const { inForce, backup } = await writePlan(plan, { ...deps, log: () => undefined }, { confirmed: [], base: request.base });
  return { said: plan.said, changed: plan.changes.length > 0, inForce, backup };
}

/**
 * Refuses, before anything is released or written, an install that was not given what the plugin's manifest asks at install (every `atInstall` setting, blank ones included, all named), a
 * setting the plugin does not ask at install, and settings sent with an action that takes none.
 * @param request what was asked
 * @param context the plan context the request is checked against
 */
function refuseUnlessGiven(request: ActionRequest, context: PlanContext): void {
  const { action, name, settings } = request;
  if (settings !== undefined && action !== "install") throw new PluginCommandRefusal(`settings are given only with install, not ${action}`);
  const plugin = pluginNamed(context.catalog, name);
  if (action !== "install" || plugin === undefined) return;
  const asked = Object.entries(plugin.settings).filter(([, entry]) => entry.atInstall !== undefined).map(([setting]) => setting);
  const given = settings ?? {};
  const unasked = Object.keys(given).filter((setting) => !asked.includes(setting));
  if (unasked.length > 0) throw new PluginCommandRefusal(`${unasked.join(", ")} ${unasked.length === 1 ? "is" : "are"} not asked at install by ${name}: ${asked.length === 0 ? `${name} asks for none` : `it asks for ${asked.join(", ")}`}`);
  const missing = asked.filter((setting) => (given[setting] ?? "") === "");
  if (missing.length > 0) throw new PluginCommandRefusal(`installing ${name} needs ${missing.join(", ")}: give ${missing.length === 1 ? "it" : "each"} before it is installed`);
}

/**
 * Whether the action needs the person's confirmation first: an uninstall always, and an install that replaces another plugin.
 * @param request the request to check
 * @param request.action the action asked
 * @param request.name the plugin's name
 * @param context the plan context the plugin's replacement is read from
 */
function needsConfirmation({ action, name }: ActionRequest, context: PlanContext): boolean {
  return action === "uninstall" || (action === "install" && replacementOf(name, context) !== null);
}
