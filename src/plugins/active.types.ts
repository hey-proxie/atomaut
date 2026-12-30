import type { resolveProviders } from "../ticket-mode/providers/providers.ts";
import type { Providers } from "../ticket-mode/providers/providers.types.ts";
import type { PickScope } from "../ticket-mode/settings/index.types.ts";
import type { ImportModule } from "./activation/loader.types.ts";
import type { loadActive } from "./active.ts";
import type { ProviderBlock } from "./concerns.ts";
import type { CodeHost } from "./contracts/code-host.types.ts";
import type { Exposure } from "./contracts/exposure.types.ts";
import type { Publisher } from "./contracts/publisher.types.ts";
import type { Reviewer } from "./contracts/reviewer.types.ts";
import type { TicketSource } from "./contracts/tracker.types.ts";
import type { Catalog, LoadedPlugin } from "./manifest.types.ts";
import type { CodeHostPolicy } from "./manifest/code-host-policy.types.ts";
import type { PluginDependencies } from "./manifest/dependencies.types.ts";
import type { ReviewerHelpers } from "./manifest/reviewer.types.ts";
import type { buildCatalog } from "./registry.ts";

/** The plugins the host enabled, loaded: ask for a concern's implementation. */
export type Active = Readonly<{
  loaded: readonly LoadedPlugin[];
  /** The enabled tracker plugin's source. REFUSES when the tracker block names a plugin with no code to run on a host (a fake, or a built-in). */
  tracker(): TicketSource;
  /** The enabled code host plugin's implementation. REFUSES when the code host block names a plugin with no code to run on a host (a fake). */
  codeHost(): CodeHost;
  /**
   * The enabled exposure plugin's implementation, or the concern's default (`local`) when the block is disabled or names none: an exposure always resolves, since serving on
   * loopback needs nothing installed. REFUSES when the exposure block names a plugin with no code to run on a host (a fake), and when this activation did not build the exposure.
   */
  exposure(): Exposure;
  /**
   * The enabled publisher plugin's implementation, or null when there is none: the block names `none`, or its plugin is disabled (A11-161). REFUSES when the block is on and names a plugin
   * with no code to run on a host (a fake), and when this activation did not build the publisher.
   */
  publisher(): Publisher | null;
  /** The enabled reviewer plugin's implementation, or null when there is none (A11-161). Refuses as {@link Active.publisher} does. */
  reviewer(): Reviewer | null;
}>;

/** The options of activating or loading the plugins: what core gives them, how their modules are imported, and which blocks to build. */
export type ActivationOptions = { deps: PluginDependencies; importModule?: ImportModule; blocks?: readonly ProviderBlock[] };


/** The host's providers, the plugins that loaded for them, and the blocks this process builds. */
export type LoadedForBlocks = { providers: Providers; loaded: readonly LoadedPlugin[]; blocks: readonly ProviderBlock[] };

/** The inputs of loading the default exposure plugin when the exposure block is off. */
export type ExposureDefaultInput = { providers: Providers; catalog: Catalog; deps: PluginDependencies; importModule: ImportModule | undefined; blocks: readonly ProviderBlock[]; enabled: readonly LoadedPlugin[] };

/** The inputs of finding the implementation of a required concern. */
export type ImplementationInput = { providers: Providers; loaded: readonly LoadedPlugin[]; concern: "tracker" | "codeHost"; label: string };

/** The inputs of finding the implementation of an optional concern (the publisher or the reviewer). */
export type OptionalImplementationInput = { providers: Providers; loaded: readonly LoadedPlugin[]; block: "publish" | "reviewer"; blocks: readonly ProviderBlock[]; label: string };

/** The options of building the plugins core gives a plugin on this machine. */
export type RealPluginDependenciesOptions = Readonly<{ env: Readonly<Record<string, string | undefined>>; stateDir: string; pick: PickScope; clones?: Readonly<Record<string, string>>; review?: CodeHostPolicy["review"]; reviewing: ReviewerHelpers; recordCalls?: boolean }>;

/** A resolved provider set with the catalog it was resolved against, as the activation tests hand them over. */
export type ProvidersAndCatalog = { providers: ReturnType<typeof resolveProviders>; catalog: ReturnType<typeof buildCatalog> };

/** A test's question of an activation, which answers the accessor under test, or the value it throws. */
export type AskActive = (active: Awaited<ReturnType<typeof loadActive>>) => unknown;

/** The concern a refusal test names: its label as the refusal words it, the fake plugin the block holds, and the block's key. */
export type RefusedConcern = { label: string; fake: string; block: string };

/** A test's call of an accessor that may refuse. */
export type AccessorCall = () => unknown;

/** A test's check run while the probe variables are set. */
export type ProbeCheck = () => void;

/** The memo of the one activation this process makes: its promise, or null before the first. */
export type ActivationMemo = { promise: Promise<Active> | null };

/** The blocks a process builds, with what names their plugins' stored secrets and reads them. */
export type BuiltBlocks = Readonly<{ providers: Providers; catalog: Catalog; deps: PluginDependencies; blocks: readonly ProviderBlock[] }>;
