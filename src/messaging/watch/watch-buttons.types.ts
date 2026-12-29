import type { Answered } from "../answers.types.ts";
import type { createFakeProvider } from "../providers/fake-provider.ts";

/** The half of a listener a test drives: it presses a button and gives what the answers path returned. */
export type ListenerHalf = { press: (data: string, id: number) => Promise<Answered>; };

/** What a test watcher is built from: the rows the watch reads and the provider it sends through. */
export type WatcherInput = { rows: Record<string, unknown>[]; provider: ReturnType<typeof createFakeProvider>; };

/** A button a message carries, by its label and the data a press returns. */
export type ButtonAction = { label: string; data: string };
