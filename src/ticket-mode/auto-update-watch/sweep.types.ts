// @ts-check
/** The types of the auto-update source: what is wrong with the auto-update, the board's last start of it, and its last look. */
import type { StatusFile } from "../../install/update/update-safety.types.ts";
import type { UpdaterState } from "./reads.types.ts";

/** What is wrong with the auto-update, and since when (ms) where the reading says it. */
export type Found = Readonly<{ target: string; reason: string; act: string; since?: number }>;

/** The board's last start of the auto-update: when, and why it failed, or null. */
export type Start = Readonly<{ at: number; failure: string | null }>;

/** The board's last look, and since when the host has been up without a sleep (ms). */
export type Look = Readonly<{ at: number; upSince: number }>;

/** The state a test of the auto-update's watch stands in: the updater, its status file, when its instance started, why a start failed, and the clock (ms). */
export type World = { state: UpdaterState; status: StatusFile; startedAt: number; failure: string | null; now: number };

/** A case that moves the `World` with `over`, and says the reason it is listed for. */
export type WorldCase = { name: string; over: Partial<World>; reason: string };

/** A case that moves the `World` with `over`. */
export type WorldOverride = { name: string; over: Partial<World> };
