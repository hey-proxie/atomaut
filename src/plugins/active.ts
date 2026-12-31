// @ts-check
import { homedir } from "node:os";

import { messagingHelpers } from "../messaging/providers/plugin-helpers.ts";
import { isActive } from "../ticket-mode/providers/providers.ts";
import type { Providers } from "../ticket-mode/providers/providers.types.ts";
import { activatedHost, forgetSlot, lightPluginDependencies, PluginActivationRefusalError, setActivated, substitutedHost, substituteHost } from "./activation/code-host-slot.ts";
import { loadDefault, loadEnabled } from "./activation/loader.ts";
import type { LoadResult } from "./activation/loader.types.ts";
import type { ActivationMemo, ActivationOptions, Active, BuiltBlocks, ExposureDefaultInput, ImplementationInput, LoadedForBlocks, OptionalImplementationInput, RealPluginDependenciesOptions } from "./active.types.ts";
import { PROVIDER_BLOCKS } from "./concerns.ts";
import { receivingCodeHost } from "./contract-compatibility/code-host-answers.ts";
import { trackerAnswersRead } from "./contract-compatibility/tracker-answers.ts";
import type { CodeHost } from "./contracts/code-host.types.ts";
import type { Exposure } from "./contracts/exposure.types.ts";
import type { Publisher } from "./contracts/publisher.types.ts";
import type { Reviewer } from "./contracts/reviewer.types.ts";
import type { TicketSource } from "./contracts/tracker.types.ts";
import { publishingHelpers } from "./handed-to-plugins/publishing-helpers.ts";
import { scrubbedRefusals, storedSecrets } from "./health-report/stored-secrets.ts";
import type { RefusalOptions } from "./index.types.ts";
import type { Catalog, LoadedPlugin } from "./manifest.types.ts";
import type { PluginDependencies } from "./manifest/dependencies.types.ts";
export { coreRowsHelpers, loadedCodeHost, PluginActivationRefusalError } from "./activation/code-host-slot.ts";
export { realExec, realExecAsync, realMode, realPlace, realProbe } from "./programs/real-seams.ts";




const refused = (message: string, options: RefusalOptions = {}): never => {
  throw new PluginActivationRefusalError(message, options);
};

const activationMemo: ActivationMemo = { promise: null };

/**
 * {@link loadActive}, once per process. `blocks` narrows what is built to some blocks (`ticket:review` builds the code host alone). The second call returns the first's result, whatever it is given; a test calls `forgetActivation`.
 * The loader is async and the contracts are not: `TicketSource` is used by code that already holds one (`createBoard`'s `ctx.source`), so an entry that needs a plugin awaits this once at its start. The board asks for `ticket:serve`, the tracker it reads for `pr:open`, and the code host alone for `ticket:review`.
 * @param providers the providers the host file enables
 * @param catalog the bundled plugins to choose from
 * @param options what the plugins are built with, and which blocks
 * @param options.deps what core gives a plugin on this machine
 * @param options.importModule how a plugin's entry module is imported, when a test gives one
 * @param options.blocks the blocks to build; every block when none is named
 */
export function activatePlugins(providers: Providers, catalog: Catalog, options: ActivationOptions): Promise<Active> {
  activationMemo.promise ??= (async () => { const active = await loadActive(providers, catalog, options); setActivated(active); return active; })();
  return activationMemo.promise;
}

/**
 * Loads the bundled plugins `providers` enables and answers their implementations. REFUSES, naming each plugin, any the loader refuses. Not memoized: see {@link activatePlugins}. An exposure always resolves: a block switched off runs the default, while a block on that names a plugin with no code is not defaulted, since the host file would then say one thing while core did another.
 * @param providers the providers the host file enables
 * @param catalog the bundled plugins to choose from
 * @param options what the plugins are built with, and which blocks
 * @param options.deps what core gives a plugin on this machine
 * @param options.importModule how a plugin's entry module is imported, when a test gives one
 * @param options.blocks the blocks to build; every block when none is named
 */
export async function loadActive(providers: Providers, catalog: Catalog, options: ActivationOptions): Promise<Active> {
  const { deps, importModule, blocks = PROVIDER_BLOCKS } = options;
  const { loaded: enabled, refusals } = await loadEnabled(providers, catalog, { deps, importModule, blocks });
  if (refusals.length > 0) return refusedLoad(refusals, { providers, catalog, deps, blocks });
  const loaded = await loadedWithExposureDefault({ providers, catalog, deps, importModule, blocks, enabled });
  return activeOf({ providers, loaded, blocks });
}

/** Refuses, naming each plugin of `refusals` and why, with the secrets the plugins of `built` have stored cut out of it: a plugin may quote one as it throws, and this reaches the log. */
async function refusedLoad(refusals: LoadResult["refusals"], built: BuiltBlocks): Promise<never> {
  const { providers, catalog, deps, blocks } = built;
  const stored = await storedSecrets({ catalog, providers: [providers], blocks, messaging: { provider: null, why: "no messaging plugin is built here" }, deps, platform: process.platform, home: deps.env.HOME ?? homedir() });
  const said = scrubbedRefusals(refusals, stored).map(({ plugin, concern, why }) => `the ${concern} plugin ${plugin} was refused: ${why}`).join("; ");
  return refused(said, { final: refusals.every(({ final }) => final === true) });
}

async function loadedWithExposureDefault({ providers, catalog, deps, importModule, blocks, enabled }: ExposureDefaultInput): Promise<readonly LoadedPlugin[]> {
  const needsDefault = blocks.includes("exposure") && !providers.blocks.exposure.enabled;
  const fallback = needsDefault ? await loadDefault("exposure", providers, { catalog, deps, importModule }) : null;
  if (fallback?.refusal !== undefined) return refused(`the exposure plugin ${fallback.refusal.plugin} was refused: ${fallback.refusal.why}`, { final: fallback.refusal.final === true });
  return fallback?.loaded === undefined ? enabled : [...enabled, fallback.loaded];
}

function activeOf({ providers, loaded, blocks }: LoadedForBlocks): Active {
  return {
    loaded,
    tracker: () => trackerAnswersRead(implementationOf<TicketSource>({ providers, loaded, concern: "tracker", label: "tracker" })),
    codeHost: () => receivingCodeHost(implementationOf<CodeHost>({ providers, loaded, concern: "codeHost", label: "code host" })),
    exposure: () => exposureOf({ providers, loaded, blocks }),
    publisher: () => optionalImplementationOf<Publisher>({ providers, loaded, block: "publish", blocks, label: "publisher" }),
    reviewer: () => optionalImplementationOf<Reviewer>({ providers, loaded, block: "reviewer", blocks, label: "reviewer" }),
  };
}

function exposureOf({ providers, loaded, blocks }: LoadedForBlocks): Exposure {
  const { provider } = providers.blocks.exposure;
  const plugin = loaded.find(({ plugin: candidate }) => candidate.concern === "exposure");
  if (plugin !== undefined) return plugin.implementation as Exposure;
  if (!blocks.includes("exposure")) return refused("the exposure was not built by this process: it asked for the other plugins only");
  return refused(`the exposure is ${provider}, which has no code to run on a host: name a bundled exposure plugin in tickets.providers.exposure (\`atomaut plugin list\`)`, { final: true });
}

/**
 * The implementation of the enabled plugin of `concern`, or the refusal that names the block and the plugin it holds.
 * @param options what the implementation is asked for
 * @param options.providers the providers the host file enables
 * @param options.loaded the plugins that loaded
 * @param options.concern the concern whose implementation is asked for
 * @param options.label the concern's name as a refusal words it
 */
function implementationOf<Implementation>({ providers, loaded, concern, label }: ImplementationInput): Implementation {
  const { provider } = providers.blocks[concern];
  const plugin = loaded.find(({ plugin: candidate }) => candidate.concern === concern);
  if (plugin === undefined) return refused(`the ${label} is ${provider}, which has no code to run on a host: name a bundled ${label} plugin in tickets.providers.${concern} (\`atomaut plugin list\`)`, { final: true });
  return plugin.implementation as Implementation;
}

/**
 * The implementation of the enabled plugin of an OPTIONAL concern (the publisher, the reviewer), or null when the block is none or disabled: "none" is the absence of an enabled plugin. The
 * refusal names the block and the plugin it holds, as {@link implementationOf} does.
 * @param options what the implementation is asked for
 * @param options.providers the providers the host file enables
 * @param options.loaded the plugins that loaded
 * @param options.block the optional block asked for
 * @param options.blocks the blocks this process builds
 * @param options.label the concern's name as a refusal words it
 */
function optionalImplementationOf<Implementation>({ providers, loaded, block, blocks, label }: OptionalImplementationInput): Implementation | null {
  const report = providers.blocks[block];
  if (!isActive(report)) return null;
  if (!blocks.includes(block)) return refused(`the ${label} was not built by this process: it asked for the other plugins only`);
  const plugin = loaded.find(({ plugin: candidate }) => candidate.name === report.provider);
  if (plugin === undefined) return refused(`the ${label} is ${report.provider}, which has no code to run on a host: name a bundled ${label} plugin in tickets.providers.${block} (\`atomaut plugin list\`)`, { final: true });
  return plugin.implementation as Implementation;
}

/** Forgets the activation, and any code host a test substituted, so a test starts from none. */
export function forgetActivation(): void {
  activationMemo.promise = null;
  forgetSlot();
}

/**
 * THE CODE HOST FOR CODE WITH NO DEPS CHAIN TO CARRY IT (A11-160): the host's own programs (`host:install`, `host:check`, the instance's start-up check) reach GitHub's wrapper from many places that are
 * called, not constructed. The entry point that needs one awaits {@link activatePlugins} (or `activateCodeHost`, which reads the host file's providers) first; this answers the implementation it built,
 * and REFUSES by name when nothing was activated, so a caller that forgot is told and never silently given a default.
 */
export function activeCodeHost(): CodeHost {
  const substitute = substitutedHost();
  if (substitute !== null) return substitute;
  const activated = activatedHost();
  if (activated === null) throw new PluginActivationRefusalError("no code host is active in this process: its entry point activates the plugins before it asks (atomaut plugin list shows the code host)");
  return activated.codeHost();
}

/** Puts `host` where {@link activeCodeHost} answers it, for a test; `null` takes it away. {@link forgetActivation} takes it away too. */
export function substituteCodeHost(host: CodeHost | null): void {
  substituteHost(host);
}

/**
 * The deps core gives a plugin on this machine: the real `fetch`, programs and files. `pick` is the board's `tickets.pick`, `clones` the host's checkouts, `review` how a reviewer
 * judges a pull request, which only a process that loaded the gate can give (`corePolicy` says what the others do), and `reviewing` the reviewer's helpers: every caller hands its own
 * (`gateHelpers()` of `reviewing-gate.ts` in a process that is not a board, the board's `reviewingHelpers` in one), so this module imports no gate and the tests of every plugin do not load it.
 * @param options what the caller gives
 * @param options.env the process environment
 * @param options.stateDir the directory the plugins keep their state in
 * @param options.pick the board's `tickets.pick`
 * @param options.clones the host's checkouts, by repository
 * @param options.review how a reviewer judges a pull request, when the policy gives one
 * @param options.reviewing the reviewer's helpers
 * @param options.recordCalls whether the deps record the calls they make
 */
export function realPluginDependencies({ env, stateDir, pick, clones = {}, review, reviewing, recordCalls }: RealPluginDependenciesOptions): PluginDependencies {
  return { ...lightPluginDependencies({ env, stateDir, pick, clones, recordCalls, ...(review !== undefined && { review }) }), messaging: messagingHelpers(), publishing: publishingHelpers(), reviewing };
}
