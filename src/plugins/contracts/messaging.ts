// @ts-check
import type { PluginDeps as PluginDependencies } from "../manifest.types.ts";

export type { ListenOptions, MessagingProvider, MessagingCapabilities, Intent, InboundEvent } from "../../messaging/providers/provider-contract.types.ts";

/**
 * What the pairing command asks of the plugin: the files the project's `messaging` key resolves to, and where its words and the one-time code go. Resolves to the exit code: 0 paired, 1 not.
 * The pairing step is not on the provider, because pairing happens before there is a chairman to build the provider with.
 */
export type MessagingPair = (options: Readonly<{ tokenFile: string; chairmanFile: string; print: (line: string) => void }>, dependencies: PluginDependencies) => Promise<number>;
