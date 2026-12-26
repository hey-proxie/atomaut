import type { ServiceName } from "./service.ts";
import type { BreakingLine } from "./update/breaking-release.types.ts";
import type { Channel } from "./update/index.types.ts";
import type { DrainRecord } from "./update/update-drain.types.ts";

/** What the move is to: the version folder's name, and the ref in the mirror it is built from. */
export type Target = Readonly<{ name: string; ref: string }>;

/** What the move is to; the release `latest` the status file reports (the target when following the newest, else the newest tag of the mirror); and the newer tags left alone for want of their UI build. */
export type Choice = Readonly<{ target: Target; latest: string; notReleased: readonly string[] }>;

/** What an update is asked for: the version or channel to move to, and whether `--force` skips the drain. */
export type UpdateRequest = { version: string | undefined; channel: Channel; force?: boolean };

/** The facts a move is applied or drained by: what it is to and from, the services that ran, the channel, whether `--force` is given, and the breaking lines it carries. */
export type MoveFacts = { target: Target; latest: string; installed: string | null; running: readonly ServiceName[]; channel: Channel; force: boolean; breaking: readonly BreakingLine[] };

/** The facts a move that keeps the version it is at is judged by. */
export type StayFacts = { target: Target; latest: string; installed: string | null; running: readonly ServiceName[]; channel: Channel };

/** The facts that find the breaking lines of a move: what it is to and from, and the channel. */
export type BreakingFacts = { target: Target; installed: string | null; channel: Channel };

/** The facts that say whether a move must drain: whether it is breaking, whether `--force` is given, and how many runs are live. */
export type DrainCheck = { breaking: boolean; force: boolean; live: number | null };

/** The facts a drain is written with: the release waited for, what it is from, the channel, the live runs, and the breaking lines. */
export type DrainFacts = { target: Target; latest: string; installed: string | null; channel: Channel; live: number; lines: readonly string[] };

/** When a drain began: the earlier drain record, if there is one, and the moment the drain began. */
export type DrainStart = Readonly<{ since: DrainRecord | null; startedAt: number }>;

/** The drain record a move writes: its target, the start it keeps, and the moment it began. */
export type DrainWrite = { target: Target; since: DrainRecord | null; startedAt: number };

/** The facts an applied move is judged by: what it is to and from, the services that ran, the channel, and whether the restart waits for starting runs. */
export type ApplyFacts = { target: Target; latest: string; installed: string | null; running: readonly ServiceName[]; channel: Channel; holdForStarts: boolean };

/** What a landed move records: the newest release, and the version the install is at. */
export type LandedFacts = { latest: string; installed: string | null };

/** What the status file records: the newest release that is released, and the version the install is at. */
export type StatusFacts = { latest: string; installed: string };

/** The newest release that is released, and the newer tags left alone for want of their UI build. */
export type NewestRelease = Readonly<{ tag: string; notReleased: string[] }>;

/** How many runs a test's restart poll finds still starting, given the pauses seen so far. */
export type StartingAfter = (pauses: number) => number | null;

/** A case of the plugin-keeping test: how many runs are live, and whether `current` moves. */
export type PluginsKeptCase = { live: number; moved: boolean };

/** A program a test records: its file, its arguments, and the environment it ran with. */
export type ProgramRun = { file: string; args: readonly string[]; env: unknown };

/** A `gh` call a test records: its arguments, and the environment it ran with. */
export type GhRun = { args: readonly string[]; env: unknown };

/** One step of the move, which the lock runs as its work. */
export type MoveStep = () => void;
