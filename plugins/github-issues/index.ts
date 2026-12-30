// @ts-check
/**
 * Imports core's types only (ADR 0001): GitHub is asked, and the token read, through `deps` (`exec`, `readFile`, `fetch`), so the contract suite runs it without the network.
 */
import type { TicketSource } from "../../src/plugins/contracts/tracker.types.ts";
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import { tokenCheck } from "./checks.ts";
import { callOnce } from "./client.ts";
import { issuesSettings, readToken } from "./settings.ts";
import { issuesSource } from "./source.ts";

/**
 * The GitHub Issues source for a tracker block. REFUSES, by name, a block whose settings are of the wrong shape, and a token that cannot be read.
 *
 * @param settings the tracker block's settings, as the host file holds them
 * @param dependencies the seams core gives the plugin: the file reader, fetch and the outside client
 */
export function create(settings: PluginSettings, dependencies: PluginDependencies): TicketSource {
  const read = issuesSettings(settings);
  const client = { token: readToken(read.token, dependencies), request: dependencies.freshFetch ?? dependencies.fetch, outside: dependencies.outside ?? callOnce };
  return issuesSource({ owner: read.owner, repo: read.repo, prefix: read.prefix, client, pick: dependencies.pick, readFile: dependencies.readFile });
}

/** This tracker has no `setup` (tracker contract 1.14, HEY-8), so doctor cannot check or create what the board needs of it: said as a warning, which fails no install. */
const UNCHECKED_SETUP: PluginCheck = Object.freeze({ name: "tracker states", ok: true, warning: true, detail: "this tracker cannot be checked: it has no setup operations",
  fix: "check by hand that the states and labels its settings name are there" });

/**
 * The rows doctor shows for the plugin: the settings and the token, and that the rest cannot be checked.
 *
 * @param settings the tracker block's settings, as the host file holds them
 * @param dependencies the seams core gives the plugin: the file reader, fetch and the outside client
 */
export const doctorChecks = (settings: PluginSettings, dependencies: PluginDependencies): readonly PluginCheck[] => [tokenCheck(settings, dependencies), UNCHECKED_SETUP];

/** Onboard asks nothing for it yet: a person sets `repo` and the token as README.md says. */
export const onboardSteps = [];
