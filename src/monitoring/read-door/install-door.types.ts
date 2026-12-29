import type { Place } from "../install.types.ts";
import type { RefreshSeams } from "../refresh.types.ts";

/** Where the step installs the door and what it runs through: each defaults to the live installation. */
export type RefreshDoorOptions = Readonly<{ place?: Place; seams?: RefreshSeams; tool?: string }>;

/** The files of a store the step writes, its two markers, and what it runs through. */
export type DoorInstall = Readonly<{ directory: string; unit: string; script: string; owed: string; installing: string; seams: RefreshSeams }>;

/** What a store had before the step: the door's unit (null without one), the tunnel's script, and whether the tunnel ran. */
export type OldFiles = Readonly<{ unit: string | null; script: string; isTunnelRunning: boolean }>;
