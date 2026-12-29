import type { FakeRowsWorld } from "../../plugins/fakes/messages/messaging-world.test.support.ts";
import type { createFakeProvider } from "../providers/fake-provider.ts";
import type { ProviderFactory } from "./reply-cli.types.ts";

/** A seed that puts rows into the fake GitHub a run reads. */
export type WorldSeed = (world: FakeRowsWorld) => void;

/** The options a command run is given: its environment, its stdin, what it reads, and the provider it sends through. */
export type RunOptions = {
  messaging?: boolean; env?: Record<string, string | undefined>; stdin?: string; seed?: WorldSeed; provider?: ReturnType<typeof createFakeProvider>;
  providers?: Record<string, ProviderFactory>; fetch?: typeof fetch; home?: string; root?: string; wakeLedgerPath?: () => Promise<string>; inbound?: string[]; spoken?: boolean;
};

/** The options of a project fixture: whether it declares messaging. */
export type ProjectOptions = { messaging?: boolean; };
