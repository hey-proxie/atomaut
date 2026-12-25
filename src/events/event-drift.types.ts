import type { Run } from "../ci-failure-class/shared-failure-groups.types.ts";
import type { recordIncident } from "../ci/ci-failure-class.ts";
import type { ProbeFacts } from "../plugins/contracts/code-host-rows-readouts.types.ts";
import type { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

/** What a probe's body said besides its tag: the newest `updated_at` of the items it read (`null` when there were none) and how many there were. */
export type Facts = { newest: string | null, count: number };

/**
 * A probe that moved, as `refreshTickSnapshot` read it. `held` is the tag it was compared with (`undefined`: none held, so a baseline); `heldFacts` is the content held with that tag
 * (`undefined`: none, so a baseline); `facts` is the content this read saw (`undefined`: the body was not readable).
 * Without a held tag and content, or with an unreadable body, nothing confirms a move, so the probe is a baseline and never drift.
 */
export type MovedProbe = { path: string; changed: boolean; held: string | undefined; heldFacts?: Facts; facts?: Facts };

/** A repository that drifted in a pass: the probe that moved and the window it moved in. */
export type Drift = { repo: string; probe: string; windowStartS: number; nowS: number };

/** The repository, its probes, and the window they moved in, as `driftOf` is given them. */
export type DriftInput = { repo: string; probes: readonly MovedProbe[]; namedSince: boolean; windowStartS: number; nowS: number };

/** Receives one line that is said about the filing. */
export type DriftLog = (line: string) => void;

/** One pass's drifts, filed as one incident. `true` when a row exists, `false` when the filing was refused. */
export type FileDrift = (drifts: readonly Drift[]) => boolean;

/** The options of `fileDrift`: the one `gh` spawn, where the lines are said, and the recorder that files the incident. */
export type FileDriftOptions = { run: Run; log?: DriftLog; record?: typeof recordIncident };

/** The options of the read of the incident rows: the run, where its failure is said, and the instant the rows are read at. */
export type StandingOptions = { run: Run; log: DriftLog; nowMs: number };

/** What a probe reads: the tag it is answered with and what its body listed (`undefined`: a body that is not the list it was asked for, which the code host reads as nothing confirmed). */
export type ProbeReading = { tag: string; facts: ProbeFacts | undefined };

/** The probes' answers: the reading chosen for each path. */
export type GhRun = (path: string) => ProbeReading;

/** A filer as the snapshot is given it: it files one pass's drifts, and answers whether the filing was made. */
export type Filer = { fileDrift: (drifts: readonly Drift[]) => boolean };

/** The held tag as the test reads it from the tag file: the content it was read with, which an old file lacks. */
export type HeldTag = { facts?: unknown };

/** The options of `reconcileAll`: the probes' answers, the instant of the pass, the filer, and the repositories the events named. */
export type ReconcileOptions = { run: GhRun; at: number; injectedFiler: Filer; changed?: string[] };

/** The options of `reconcile`: the probes' answers, the instant of the pass, the filer, and the repositories the events named. */
export type ReconcileReadOptions = { at: number; f: Filer; changed?: string[] };

/** A probe the code host was asked since the test last emptied the list: the path, and the tag it held. */
export type AskedProbe = { path: string; etag: string | undefined };

/** Decides whether a filing is accepted: `true` when it is. */
export type Accepts = () => boolean;

/** The fake code host of the running test, or `null` before the first one is made. */
export type HostState = { current: ReturnType<typeof createFakeCodeHost> | null };
