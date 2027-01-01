import type { CompileCacheRead } from "../../compile-cache/status.types.ts";
import type { ServiceName, ServiceState } from "../../install/service.ts";
import type { StatusFile } from "../../install/update/update-safety.types.ts";
import type { BoardShare } from "../board-load/share.types.ts";
import type { ReadWindows } from "../claude-limits/reading.types.ts";
import type { GithubLine } from "../github-line/line.types.ts";
import type { Psi } from "../host-pressure/host-readings/psi.types.ts";
import type { ForcedSavesRead } from "../host-pressure/pressure-watch/forced-saves.types.ts";
import type { Resource, Sample } from "../host-pressure/sample.types.ts";
import type { Pressure, PressureState, SetAside } from "../host-pressure/state.types.ts";
import type { Ledger, Reserve } from "../jobserver/index.types.ts";
import type { ReviewLimits } from "../review-limits/limit-words.types.ts";
import type { Kept } from "./host-read/kept-part.types.ts";

/** One service: its state, or `unknown` with why. */
export type ServiceRow = Readonly<{ name: ServiceName; state: ServiceState | "unknown"; why?: string }>;

/** A start that waits to fit the host, by what it is called: why, in full and in a few words. */
export type HeldStart = Readonly<{ run: string; reason: string; brief: string }>;

/** A frozen run: its ticket's key, or its unit for a run that is no ticket's (`runLabel`), since when, and what it used. */
export type FrozenHost = Readonly<{ run: string; since: number; bytes: number }>;

/** A service outside the runs that holds a token: its unit, what it uses now and what it is held to (`services.ts`). */
export type HostService = Readonly<{ service: string; bytes: number; recentBytes: number }>;

/** A lease as `board_status` says it: its name, who holds it (a run's ticket key or its unit, a service's name, `a shell` for a person's), and what it holds. */
export type LeaseHolder = Readonly<{ name: string; holder: string; jobs: number; memoryBytes: number }>;

/** What holds the CPU tokens (an older board serves none): the cores, how many are free, what is kept for short work, the live runs and the cores they hold together (HEY-446; an older board says none), the heavy services that hold one each, and the leases. */
export type TokenRead = Readonly<{ cores: number; free: number; reserve: Reserve; runs: number; runCores?: number; services: number; leases: readonly LeaseHolder[] }>;

/** The board's part in the pressure (an older board serves none): its share of the disk's writes and the CPU used, and what was set aside as its own, for which no start is held. */
export type BoardPart = Readonly<{ share: BoardShare | null; setAside: readonly SetAside[] }>;

/** What the brake on the load goes by (HEY-451; an older board, and one that does not know the share in use, serves none): the share of the processors in use, whether the load holds the starts, the runnable tasks, and the run with the most of them. */
export type ProcessorRead = Readonly<{ inUse: number; isHolding: boolean; runnable: number | null; most: Readonly<{ run: string; runnable: number }> | null }>;

/** What a pressure read takes of {@link ProcessorRead}: nothing when the share in use is not known. */
export type ProcessorPart = Readonly<{ processors?: ProcessorRead }>;

/** The figures of a host that could be read: its pressure, PSI, memory, swap, load and heavy services, and, on a pressed disk, what forces the saves (HEY-487). */
export type PressureFigures = Readonly<{
  state: Pressure; psi: Readonly<Record<Resource, Psi>>; availableBytes: number; totalBytes: number; swapUsedBytes: number; swapTotalBytes: number; load: number; cores: number; services: readonly HostService[]; tokens?: TokenRead; board?: BoardPart; processors?: ProcessorRead; forcedSaves?: ForcedSavesRead;
}>;

/** The host's pressure: its figures and heavy services, or why it cannot be read; with the starts that wait to fit it and the runs frozen for it. */
export type PressureRead = Readonly<{ held: readonly HeldStart[]; frozen: readonly FrozenHost[] }> & (Readonly<{ unavailable: string }> | PressureFigures);

/** What `GET /api/host` answers: the 1, 5 and 15 minute load, the cores `fill` counts, every service of `SERVICE_NAMES`, the update status file as read, the compile cache's status file as read (an older board serves none), the limits of the reviewer's Codex plan (none from an older board, or one with no atomic reviewer), Claude's allowance as the live runs last said it (none from an older board, or when no run has said it), and the pressure. A board with no jobserver serves no `pressure`. */
export type HostRead = Readonly<{ load: readonly number[]; cores: number; services: readonly ServiceRow[]; update: StatusFile; compileCache?: CompileCacheRead; pressure?: PressureRead; reviewLimits?: ReviewLimits; claudeLimits?: ReadWindows; githubLine?: GithubLine; stale?: readonly StaleHostPart[] }>;

/** A board's kept reader of its host. */
export type HostReader = () => Promise<HostRead>;

/** Reads one part of the host. */
export type PartRead<Value> = () => Promise<Value>;

/** A part as a field of the answer, which is left out when there is no reading. */
export type PartField<Name extends HostPartName, Value> = { [Key in Name]?: NonNullable<Value> };

/** One service's kept state. */
export type ServicePart = Readonly<{ name: ServiceName; part: Kept<ServiceRow> }>;

/** The services as the answer holds them, and as one part of the read. */
export type Services = Readonly<{ rows: ServiceRow[]; part: Kept<ServiceRow[]> }>;

/** Reads every service's state, each within the bound. */
export type ServicesRead = () => Promise<Services>;

/** The parts of the read that run a program or read files, by their names in the answer. */
export type HostPartName = "services" | "compileCache" | "reviewLimits" | "claudeLimits" | "githubLine";

/** A part that was not read in time for the answer (HEY-660): when the reading in the answer was made, null when there has been none, and why the read failed when it did. */
export type StaleHostPart = Readonly<{ part: HostPartName; at: number | null; why?: string }>;

/** What the read reads through. `pressure` is absent on a board with no jobserver. */
export type HostDependencies = Readonly<{ load: () => readonly number[]; cores: () => number; state: (name: ServiceName) => Promise<ServiceState>; update: () => StatusFile; compileCache: () => Promise<CompileCacheRead>; pressure?: PressureReader; reviewLimits?: ReviewLimitsReader; claudeLimits?: ClaudeLimitsReader; githubLine?: () => Promise<GithubLine | undefined> }>;

/** A reader of Claude's allowance, null when no run has said it. */
export type ClaudeLimitsReader = () => Promise<ReadWindows | null>;

/** The readers a board adds to the machine's own. */
export type DefaultReaders = Pick<HostDependencies, "pressure" | "reviewLimits" | "claudeLimits">;

/** A reader of the limits of the reviewer's Codex plan. */
export type ReviewLimitsReader = () => Promise<ReviewLimits>;

/** A reader of the host's pressure, as the jobserver gives it. */
export type PressureReader = () => PressureRead;

/** A start that waits for the host to fit it: its run, why it waits, and a brief of it. */
export type HeldWait = Readonly<{ run: string; wait: string; brief: string }>;

/** A run frozen for the host: its unit, since when, and the bytes it used. */
export type FrozenUnit = Readonly<{ unit: string; since: number; bytes: number }>;

/** What the pressure is made of: the last sample and its state, what waits to fit, and what is frozen. */
export type PressureSource = Readonly<{ sample: Sample; state: PressureState | null; ledger: Ledger; runs?: number; share?: BoardShare; forcedSaves?: ForcedSavesRead; held: readonly HeldWait[]; frozen: readonly FrozenUnit[] }>;

/** What the route reads through: the host reader (the real one when absent). */
export type HostRouteDependencies = Readonly<{ host?: () => Promise<HostRead> }>;

/** The figures a lease is written with: its name, the jobs it holds, and the memory it may use. */
export type LeaseFigures = Readonly<{ name: string; jobs: number; memoryBytes: number }>;
