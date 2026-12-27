import type { Place } from "../install.types.ts";

/** What applying the store's settings runs through, for tests to replace. */
export interface StoreSettingsSeams {
  /** The release's compose file. */
  release: string;
  /** Runs `docker` with `commandArguments` and returns what it printed. It throws when the command fails. */
  docker(commandArguments: readonly string[]): string;
  say(line: string): void;
  /** Waits long enough for a container that cannot run to have stopped. */
  settle(): void;
}

/** Where the store is installed, and what a refresh runs through: each defaults to the live installation. */
export type RefreshStoreSettingsOptions = Readonly<{ place?: Place; seams?: Partial<StoreSettingsSeams> }>;

/** The files of a store's folder that applying its settings reads and writes. */
export type StoreFiles = Readonly<{ installed: string; beside: string; previous: string; owed: string; refused: string }>;

/** One store whose settings are applied: where it is, its files and what they are applied through. */
export type AppliedFile = Readonly<{ place: Place; files: StoreFiles; seams: StoreSettingsSeams }>;

/** A container of the store as Docker reports it. */
export type ContainerState = Readonly<{ id: string; service: string; status: string; restarts: number }>;
