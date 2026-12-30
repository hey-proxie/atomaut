import type { Attempted } from "../../lib/attempt.types.ts";
import type { BoardClient } from "../../mcp/board/board-client.types.ts";
import type { ErrorsRead } from "../failure-alerts/errors.types.ts";
import type { ProcessMachine, UnitCleaner } from "../ticket-process/machine.types.ts";

/** What the command reads and does: the machine's systemd and clock, the board's errors read, the new unit's suffix, and the folder, lookup and removal of the mark its first run leaves for its second. */
export type PlantDependencies = Readonly<{
  machine: Pick<ProcessMachine, "launch" | "now" | "wait"> & UnitCleaner;
  board: () => BoardClient;
  suffix: () => string;
  markerDir: string;
  isMarked: (marker: string) => boolean;
  removeMark: (marker: string) => void;
}>;

/** The command's exit code, and what it prints: on stderr when it could not do its job (`refused`), else on stdout. */
export type PlantResult = Readonly<{ code: number; out: string; refused?: true }>;

/** What the wait for the listing came to: listed after so long, not listed, or not known because the read stopped answering. */
export type Listing = Readonly<{ kind: "listed"; afterMs: number } | { kind: "not-listed" } | { kind: "unknown"; why: string }>;

/** How the planted unit ended: finished by systemd's second run, cleared by the command, or neither, and why. */
export type Clearance = Readonly<{ kind: "finished" } | { kind: "cleared" } | { kind: "stuck"; why: string }>;

/** The exit code and the line that a listing earns. */
export type ListingVerdict = Readonly<{ code: number; said: string }>;

/** One try at the errors read: the board it was asked of, and what the read said. */
export type BoardTry = Readonly<{ board: BoardClient; answer: Attempted<ErrorsRead> }>;

/** A planted unit, by its `unit` name and the clock time `plantedAt` it was planted. */
export type PlantedUnit = Readonly<{ unit: string; plantedAt: number }>;

/** What the fake errors read of a test says `elapsedMs` after the plant; it THROWS for a read that fails. */
export type FakeErrorsRead = (elapsedMs: number) => "listed" | "absent" | "other-unit";

/** The options a test's fake world is built with: its errors read, whether systemd refuses launches or keeps a late run, and the clean-up verbs it refuses. */
export type FakeWorldOptions = { read?: FakeErrorsRead; refuses?: boolean; isStuck?: boolean; refused?: readonly string[] };

/** A test's fake machine, board and records, with the dependencies the command is run with. */
export type FakeWorld = Readonly<{
  deps: PlantDependencies;
  launches: string[][];
  paths: string[];
  /** Each clean-up call, as its verb and the unit it names. */
  cleanUps: string[];
  isMarkLeft: () => boolean;
}>;
