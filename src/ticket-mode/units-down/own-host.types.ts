import type { RunResult } from "../../install/service.ts";
import type { PortHost } from "../../install/terminal-holder/index.types.ts";

/** What the board reads its host through. Every name of a unit it passes on is systemd's own. */
export type UnitsDownSeams = Readonly<{
  /** The host's name, as its journal lines carry it. */
  host: string;
  platform: NodeJS.Platform;
  uid: number;
  /** The user's systemd folder. */
  installedDir: string;
  /** The project's unit prefix, or "" where it cannot be read. */
  prefix: string;
  systemctl: (arguments_: readonly string[]) => Promise<RunResult>;
  /** The newest entry the unit's own process wrote in the journal; throws when the journal cannot be read. */
  journal: (unit: string) => Promise<string>;
  read: (path: string) => string | null;
  /** The journal's entries, one JSON object a line, for the user units that failed since `sinceMs`; throws when it cannot be read. A board without it says no unit is gone (HEY-454). */
  failures?: (sinceMs: number) => Promise<string>;
  portHost: Pick<PortHost, "listeners" | "process">;
  say: (line: string) => void;
}>;

/** A unit as `systemctl show` prints it. */
export type Shown = Readonly<Record<string, string>>;

/** A failed unit, the file systemd loaded it from, and whether it is its timer that is enabled, not the unit. */
export type OwnUnit = Readonly<{ unit: string; since: number | null; path: string; timer?: true }>;
