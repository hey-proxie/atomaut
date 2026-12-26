import type { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { CodeHostWrapper } from "../plugins/contracts/code-host.ts";
import type { GithubRole } from "../host/host-config.ts";
import type { readAgents } from "../agents/herdr-agents.ts";
import type { recordFailures } from "../failures/failure-ledger.ts";
import type { HostConfig } from "./shipped-unit-texts-and-declarations.ts";
import type { ownedIdentityFiles } from "./host-drift-findings-and-notes.ts";
import type { reviewerDoorPath } from "../reviewer/reviewer-door-path.ts";
import type { ghWrapperDivergence, writeGhWrapper } from "./gh-wrapper-and-notes.ts";

/** Writes one line of output: a progress line, or a note. */
export type LineReporter = (line: string) => void;

/** The optional line reporter an entry point takes as `err`, stderr by default. */
export type LineReporterOption = { err?: LineReporter };

/** The folder of the tool this process runs from, which the writer compares with the host's tool; a test names its own, and nothing else does. */
export type RunsFromOption = { runsFrom?: string };

/** Where the installer writes: the file-system calls it makes, its options, and where its progress lines go. */
export type IdentityInstallOptions = Parameters<typeof ownedIdentityFiles>[0] & RunsFromOption & {
  mkdir?: typeof mkdirSync; write?: typeof writeFileSync;
  chmod?: typeof chmodSync; rename?: typeof renameSync; out?: LineReporter; allowNoApps?: boolean; onlyChanged?: boolean;
};

/** One owned identity install: where it writes, the wrapper and its `gh` target, the options, and the writers. */
export type IdentityInstall = {
  where: NonNullable<Parameters<typeof ownedIdentityFiles>[0]>; wrapper: CodeHostWrapper | null; gh: string | null; onlyChanged: boolean; allowNoApps: boolean; runsFrom?: string;
  mkdir: typeof mkdirSync; write: typeof writeFileSync; chmod: typeof chmodSync; rename: typeof renameSync; out: LineReporter;
};

/** One file to write: its target path, its mode and the text it must hold. */
export type IdentityFileWrite = { target: string; mode: number; text: string; };

/** The options of `writeGhWrapper`: what to write and where, the host it is rendered from, and the file-system calls. */
export type GhWrapperWriteOptions = {
  target: string; mode: number; text: string; host: Readonly<HostConfig>; allowNoApps?: boolean; under?: boolean; realBin?: string; wrapper?: CodeHostWrapper;
  mkdir?: typeof mkdirSync; write?: typeof writeFileSync; chmod?: typeof chmodSync; rename?: typeof renameSync; read?: typeof readFileSync;
  hostFile?: string; runsFrom?: string;
};

/** A role whose mint failed, with the reason, or null when it did not fail. */
export type MintFailureRow = { role: GithubRole; failure: string | null; };

/** The start-up's inputs: the host and wrapper, and the line reporter the ERROR and re-render lines go to. */
export type StartRerender = NonNullable<Parameters<typeof ghWrapperDivergence>[0]> & RunsFromOption & { host: Readonly<HostConfig>; wrapper: CodeHostWrapper; err: LineReporter };

/** What a re-render did: the path it wrote, and the reason it was refused, when it was. */
export type RerenderOutcome = { rerendered: string | null; refused: string | null };

/** The host and wrapper a re-render writes the shipped wrapper with. */
export type WrapperWrite = Pick<Parameters<typeof writeGhWrapper>[0], "host" | "read" | "wrapper" | "runsFrom">;

/** Reports the path of a file that was written. */
export type TargetAnnouncer = (target: string) => void;

/** The optional file reader a wrapper is read with. */
export type ReadFileOption = { read?: typeof readFileSync };

/** The options of the silent-role tick: the host, the clock, the reads, the log path and the recorder, and where its lines go. */
export type SilentRoleTickOptions = {
  host?: HostConfig; now?: number; read?: typeof readFileSync; logPath?: string;
  record?: typeof recordFailures; err?: LineReporter;
};

/** The silent-role tick as it runs: the same options, with every one of them given and the line reporter named `err`. */
export type SilentRoleTick = { host: HostConfig; now: number; read: typeof readFileSync; logPath?: string; record: typeof recordFailures; err: LineReporter };

/** An error that carries a `code`, as a file-system error does. */
export type CodedError = { code?: string };

/** The state of the installed reviewer door against the shipped one. */
export type ReviewerDoorStateName = "CURRENT" | "DRIFTED" | "NOT INSTALLED" | "SOURCE UNREADABLE";

/** What the reviewer door reads: its state, where it is installed, and the sizes of both copies. */
export type ReviewerDoorReading = { state: ReviewerDoorStateName; target: string; shippedBytes: number; installedBytes: number | null; };

/** The options of the reviewer door's state read: where the installed copy and its shipped source are read from. */
export type ReviewerDoorStateOptions = Parameters<typeof reviewerDoorPath>[0] & { read?: typeof readFileSync; source?: string; };

/** The options of the reviewer door's install: the runner, output and reader, all optional. */
export type ReviewerDoorInstallOptions = Parameters<typeof reviewerDoorPath>[0] & {
  run?: (file: string, arguments_: string[]) => string; out?: LineReporter; onlyChanged?: boolean; read?: typeof readFileSync;
};

/** The seats a host's roster and herdr name, each read as a list or `null` when it could not be read. */
export type SeatDependencies = { seats?: string[] | null, agents?: ReturnType<typeof readAgents> };

/** The seats read for the persistent-seat check: the roster's seats and herdr's agents, each `null` when it could not be read. */
export type SeatReading = { seats: string[] | null; agents: ReturnType<typeof readAgents>; };

/** The options of re-rendering the installed wrapper: where it is, and the file-system calls that write it. */
export type RerenderGhWrapperOptions = Parameters<typeof ownedIdentityFiles>[0] & RunsFromOption & {
  mkdir?: typeof mkdirSync; write?: typeof writeFileSync; chmod?: typeof chmodSync; rename?: typeof renameSync;
};
