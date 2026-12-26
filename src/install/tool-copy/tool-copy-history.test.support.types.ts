import type { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";

/** The acts a history is made with, in either world. */
export type HistoryActs = Readonly<{ commit: (message: string) => string; branch: (name: string) => void; tag: (name: string) => void; checkout: (name: string) => void }>;

/** An install's folders: the install's own folder, and the folder of each of its versions. */
export type InstallLayout = { tool: string; folder: (name: string) => string };

/** A checkout to make: the repository it is cloned from, the folder it goes in, and the commit it is detached at. */
export type CheckoutRequest = { from: MemoryRepository; path: string; at: string };
