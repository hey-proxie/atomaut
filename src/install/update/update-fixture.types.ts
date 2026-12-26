/**
 * Types of `update-fixture.ts`: the state a fixture is built from, the options it takes, and the release and changelog shapes its helpers write.
 */
import type { ReleaseWorld } from "./release-world.types.ts";
import type { UiSource } from "./ui-asset.types.ts";
import type { ServiceName, ServiceState } from "../service.ts";

/** The state a fixture's stand-ins are built from: what the build, the services, the runs and the releases answer. */
export interface FixtureState {
  ui: UiSource;
  failBuild: boolean;
  pauses: number[];
  startingAfter: ((pauses: number) => number | null) | undefined;
  live: number;
  restartsItself: string[];
  starting: number | null;
  inUse: readonly string[] | null;
  now: number;
  root: string;
}

/** The options of a fixture: the services' starting states, the live runs, the queue's runs, the platform, and the world it runs in. */
export type UpdateFixtureOptions = { states?: Partial<Record<ServiceName, ServiceState>>; live?: number | null; inUse?: readonly string[] | null; platform?: "linux" | "darwin"; world?: ReleaseWorld };

/** The UI source a fixture's update fetches its builds from. */
export type FixtureUi = { ui: UiSource };

/** The options of a release a fixture cuts: its changelog summary, whether it ships a UI build, and the files it holds. */
export type ReleaseOptions = { summary?: string; shipsUiBuild?: boolean; files?: Readonly<Record<string, string>> };

/** A release a fixture writes into its repository: its folder, its version, its files and whether it ships a UI build. */
export type ReleaseWriting = { work: string; version: string; files: Readonly<Record<string, string>>; shipsUiBuild: boolean };

/** One changelog entry a fixture adds: the repository, the changelog it extends, the version and its summary. */
export type ChangelogEntry = { work: string; previous: string; version: string; summary: string };
