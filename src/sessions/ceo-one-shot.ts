// @ts-check
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { fleetOrLabAcceptance } from "../acceptance-commands/command-classes-and-declarations.ts";
import { hostConfigPath } from "../host/host-config.ts";
import { declaredRegionFiles, declaresNoCommit } from "../specs/region-paths.ts";
import { STAND_IN_MAX_AGE_MS, readStandIns, standInPath, writeStandIn } from "../row-claim/lane-stand-in.ts";
import type { LaneStandIn } from "../row-claim/index.types.ts";
import { briefRoleSentence } from "./spawn-role-brief.ts";
import type { SpawnClaimer } from "../wake/pull-request-spawn-orders.ts";
import { fleetHoldUntil } from "../holds/waiting-condition.ts";

/** The cause the gate writes for a ready row of a lane, and the session it addresses it to when the lane is that lane's owner's. */
const GATE_CAUSE = "ready-row-unclaimed";

/** A row and the tracker it is in, as `wake.ts`'s `RowRef`: `key` is `""` for the first tracker. */
export type OneShotRow = { key: string; number: number; };

/** What the spawn path asks of a one-shot run. */
export type OneShot = {
  /** Why this order must not start a seat now, or `null`. Asked before the claim and before any pane exists. */
  hold: (row: OneShotRow, seat: string, live: readonly { label: string; }[]) => string | null;
  /** Record that `seat` was spawned for `row` as the lane's one-shot: what `laneReason` honours (#947). Called before the claim, and only for a one-shot order. */
  stand: (row: OneShotRow, seat: string) => void;
  /** Take that record back, for a spawn that was refused or failed after {@link OneShot.stand}. */
  forget: (row: OneShotRow, seat: string) => void;
};

/** What one one-shot lane is: its flag, the owner whose ready rows it converts, its causes and the brief its seat reads. */
export type OneShotLane = {
  /** The log line's prefix, as `ceo-one-shot`. */
  tag: string;
  /** The flag's key in the host declaration, as `workers.ceoOneShot`. Exactly `true` turns the lane on. */
  flag: string;
  /**
   * The session the gate addresses the lane's ready rows to, and the `owner` of its stand-in records.
   * Its records name a seat that was spawned, so a standing session of the same name is still refused by `laneReason`.
   */
  owner: string;
  /** The lane's one-shot causes: a SIBLING of `wake.ts`'s `SPAWN_CAUSES`, never a member of it. */
  causes: readonly string[];
  /** The role brief the spawned seat is sent to read; one of `SPAWN_BRIEF_ROLES`. */
  briefRole: string;
};

/** The seams {@link createOneShot} takes: the row's reader, and where the records live, the clock and the writer, which a test passes in. */
type CreateOptions = {
  readRow: (row: number, key?: string) => { body: string; };
  path?: string; now?: () => number; write?: typeof writeStandIn;
};

/** The seams {@link oneShotClaimer} takes: the row an order is about, and the labels present now. */
type ClaimerOptions = { rowOf: (order: { causeKey: string; }) => OneShotRow | null; live: readonly { label: string; }[]; };

/**
 * THE ONE FACTORY BOTH ONE-SHOT LANES BUILD FROM (#914 Change 2): the ceo's here and the orchestrator's in `orchestrator-one-shot.ts`. Each lane is its {@link OneShotLane}; the
 * flag reader, the order filter, the spawn-path guard and the claimer are the same code with that lane's names, so a change to one lane cannot drift from the other.
 *
 * Only `session`, `cause` and `briefRole` change, because `causeKey` is the ledger's identity: the delivery count, the already-woken check and the claimed row are the standing order's own.
 * A flag that cannot be read, or is not a boolean, leaves the lane off and is said, because a flag that silently does nothing is the failure to see; a wake is never refused for this. Each line is said once per process, not once per tick.
 *
 * @param lane the lane's names, flag, owner, causes and brief
 */
export function oneShotFactory(lane: OneShotLane) {
  const causes: readonly string[] = Object.freeze([...lane.causes]);
  const said = new Set<string>();
  const enabled = (opts?: LaneFlagOptions): boolean => readLaneFlag(lane, said, opts);
  return {
    causes, enabled,
    isOrder: (order: OrderLike): boolean => isLaneOrder(causes, order),
    withOneShot: <T extends OrderLike>(orders: readonly T[], opts?: WithOneShotOptions<T>): readonly T[] => withLaneOneShot({ lane, causes }, orders, { enabled: opts?.enabled ?? enabled, admits: opts?.admits }),
    create: (opts: CreateOptions) => createOneShot(lane, opts),
    claimer: (inner: SpawnClaimer | undefined, oneShot: OneShot | undefined, opts: ClaimerOptions) => oneShotClaimer(lane.owner, { inner, oneShot, ...opts }),
  };
}

type OrderLike = { session: string; cause?: string; };
type WithOneShotOptions<T> = { enabled?: () => boolean; admits?: (order: T) => boolean; };
type LaneFlagOptions = { path?: string; read?: (path: string) => string; log?: (line: string) => void; };

function isLaneOrder(causes: readonly string[], order: OrderLike): boolean {
  return order.session === "engineers" && causes.includes(String(order.cause));
}

function withLaneOneShot<T extends OrderLike>({ lane, causes }: { lane: OneShotLane; causes: readonly string[]; }, orders: readonly T[],
  { enabled, admits = () => true }: { enabled: () => boolean; admits?: (order: T) => boolean; }): readonly T[] {
  const { owner, briefRole } = lane;
  const changes = (order: T) => order.session === owner && order.cause === GATE_CAUSE;
  if (!orders.some(changes) || !enabled()) return orders;
  return orders.map((order) => (changes(order) && admits(order)
    ? { ...order, session: "engineers", cause: causes[0], briefRole }
    : order));
}

function readLaneFlag(lane: OneShotLane, said: Set<string>, { path = hostConfigPath(), read = (file: string) => readFileSync(file, "utf8"), log = (line: string) => process.stderr.write(`${line}\n`) }: LaneFlagOptions = {}): boolean {
  const say = sayOnce(said, log);
  const parsed = declaredOf(lane, { path, read, say });
  if (parsed === null) return false;
  const workers = (parsed.value as { workers?: unknown } | null)?.workers;
  const field = lane.flag.replace(/^workers\./, "");
  const flag = typeof workers === "object" && workers !== null ? (workers as Record<string, unknown>)[field] : undefined;
  if (flag !== undefined && typeof flag !== "boolean") say(`${lane.tag}: ${lane.flag} in ${path} is ${JSON.stringify(flag)}, not true or false; it is off`);
  return flag === true;
}

function declaredOf(lane: OneShotLane, { path, read, say }: { path: string; read: (path: string) => string; say: (line: string) => void; }): { value: unknown; } | null {
  try {
    return { value: JSON.parse(read(path)) };
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException)?.code !== "ENOENT") say(`${lane.tag}: ${path} could not be read (${String((cause as Error)?.message ?? cause).split("\n")[0].slice(0, 160)}); ${lane.flag} is off`);
    return null;
  }
}

function sayOnce(said: Set<string>, log: (line: string) => void): (line: string) => void {
  return (line: string) => {
    if (said.has(line)) return;
    said.add(line);
    log(line);
  };
}

/**
 * THE CLAIMER A ONE-SHOT RUN'S SPAWN USES: `inner`'s, preceded by {@link OneShot.hold} and {@link OneShot.stand}, and followed by {@link OneShot.forget} when the claim is refused or
 * the spawn is undone after it (`release`). `spawnWorker` asks its host, brief and claimability checks BEFORE `claim`, so a record is only ever written for a seat about to claim.
 *
 * A REFUSAL, NOT A THROW, FOR A MISSING PIECE: with no `oneShot` or no `inner` the order is not spawned, because the one-at-a-time rule and the claim are what this run exists behind.
 *
 * @param owner the lane's owner, named in the refusals and as the records' owner
 * @param opts the spawn path's own claimer, the lane's hold and stand, and {@link ClaimerOptions} the rest
 * @param opts.inner the spawn path's own claimer; without it the order is refused
 * @param opts.oneShot the lane's hold and stand; without it the order is refused
 * @param opts.rowOf the row an order is about (`wake.ts`'s `rowRefOfOrder`); a parameter, so this module does not import the file that imports it
 * @param opts.live the labels present now, which {@link OneShot.hold} reads for a run that is live
 */
function oneShotClaimer(owner: string, { inner, oneShot, rowOf, live }: ClaimerOptions & { inner: SpawnClaimer | undefined; oneShot: OneShot | undefined; }): SpawnClaimer | { refusal: string } {
  if (inner === undefined || oneShot === undefined) {
    return { refusal: `a one-shot ${owner} run needs the claim and the one-at-a-time guard, and was handed ${inner === undefined ? "no claimer" : "no guard"}` };
  }
  const guard = { owner, inner, oneShot, rowOf, live };
  return {
    claim: oneShotClaim(guard),
    release: oneShotRelease(guard),
    ...(inner.tier === undefined ? {} : { tier: inner.tier }),
  };
}

type ClaimGuard = ClaimerOptions & { owner: string; inner: SpawnClaimer; oneShot: OneShot; };

function oneShotClaim({ owner, inner, oneShot, rowOf, live }: ClaimGuard): SpawnClaimer["claim"] {
  return (order, role, env) => {
    const row = rowOf(order);
    if (row === null) return { refusal: `a one-shot ${owner} run names no row ("${order.causeKey}"), so there is no row to hold or claim` };
    const held = oneShot.hold(row, role, live);
    if (held !== null) return { refusal: `held: ${held}` };
    oneShot.stand(row, role);
    const claimed = inner.claim(order, role, env);
    if ("refusal" in claimed) oneShot.forget(row, role);
    return claimed;
  };
}

function oneShotRelease({ inner, oneShot }: ClaimGuard): SpawnClaimer["release"] {
  return (claimed, role, env) => {
    oneShot.forget({ key: claimed.key ?? "", number: claimed.row }, role);
    return inner.release(claimed, role, env);
  };
}

/**
 * The lane's hold, stand and forget (#914, #947), for one lane: {@link OneShot.hold} asks the row and the live seats, and {@link OneShot.stand} and {@link OneShot.forget} write and take
 * back the record a one-shot seat stands on.
 *
 * The brief is checked before the claim, because a brief that cannot be named throws only after the row is claimed and a pane sits idle on it. `forget` takes a record back when the claim is refused or the spawn fails after it, so no record outlives a seat that never ran.
 * A held order is not recorded, so the next tick asks again, and only this lane's records hold it, so a live orchestrator run does not. The hardware is single-operator, so one run at a time. `hold` does not edit `ROUTED_TO`, `FLEET_LAB_PATTERNS` or `fleetOrLabAcceptance`.
 *
 * @param lane the lane whose records these are: its `owner` writes them and its `briefRole` is checked before the claim
 * @param opts the row's body, the records' path, the clock and the stand-in's writer
 * @param opts.readRow the row's body, one read; THROWS when it cannot (the order is then held: whether its Acceptance reaches the hardware is not known)
 * @param opts.path where the records live; the host's by default, a parameter so a test hands it a temp file
 * @param opts.now the clock, for the fleet-hold date and the stand-in's age; `Date.now` by default
 * @param opts.write the writer of #947 (`lane-stand-in.ts`); a parameter so a test can count its calls
 */
function createOneShot(lane: OneShotLane, { readRow, path = standInPath(), now = Date.now, write = writeStandIn }: CreateOptions): OneShot {
  const seams: Seams = { owner: lane.owner, briefRole: lane.briefRole, readRow, path, now, write };
  return {
    hold: (row, seat, live) => holdOneShot(seams, { row, seat, live }),
    stand: (row, seat) => standOneShot(seams, row, seat),
    forget: (row, seat) => forgetOneShot(seams, row, seat),
  };
}

type Seams = { owner: string; briefRole: string; readRow: CreateOptions["readRow"]; path: string; now: () => number; write: typeof writeStandIn; };
type HoldCall = { row: OneShotRow; seat: string; live: readonly { label: string; }[]; };
type HoldReason = HoldCall & { body: string; };

function holdOneShot(seams: Seams, { row, seat, live }: HoldCall): string | null {
  const briefFault = briefFaultOf(seams.briefRole);
  if (briefFault !== null) return briefFault;
  const read = rowBodyOrRefusal(seams.readRow, row);
  if ("refusal" in read) return read.refusal;
  return holdReasonOf(seams, { row, seat, live, body: read.body });
}

function briefFaultOf(briefRole: string): string | null {
  try {
    briefRoleSentence(briefRole);
    return null;
  } catch (err) {
    return `the ${briefRole} brief cannot be named (${String((err as Error).message).split("\n")[0]})`;
  }
}

function rowBodyOrRefusal(readRow: CreateOptions["readRow"], row: OneShotRow): { body: string; } | { refusal: string; } {
  try {
    return { body: readRow(row.number, row.key).body };
  } catch (err) {
    return { refusal: `${rowMention(row)} could not be read (${String((err as Error).message ?? err).split("\n")[0].slice(0, 160)}), so whether its Acceptance reaches the fleet or the lab is not known and it is held, not guessed` };
  }
}

function holdReasonOf(seams: Seams, { row, seat, live, body }: HoldReason): string | null {
  const until = fleetHoldUntil(body);
  if (until !== null && Date.parse(until) > seams.now()) return `${rowMention(row)} carries \`Fleet-hold-until: ${until}\``;
  if (fleetOrLabAcceptance(body) === null) return null;
  const running = otherLiveRuns(seams, seat, live);
  if (running.length === 0) return null;
  return `${rowMention(row)}'s Acceptance names a fleet or lab command and one ${seams.owner} run is live (${running.map((r) => `${r.seat} for #${r.row}`).join(", ")}): `
    + "the hardware is single-operator, so this order is held until that run ends";
}

function otherLiveRuns({ owner, path, now }: Seams, seat: string, live: HoldCall["live"]) {
  const present = new Set(live.map((agent) => agent.label));
  return readStandIns(path).filter((r) => r.owner === owner && r.seat !== seat && present.has(r.seat)
    && now() - r.writtenAt >= 0 && now() - r.writtenAt <= STAND_IN_MAX_AGE_MS);
}

function standOneShot({ owner, path, write, now }: Seams, row: OneShotRow, seat: string): void {
  write({ seat, row: row.number, owner }, { path, now: now() });
}

function forgetOneShot({ owner, path }: Seams, row: OneShotRow, seat: string): void {
  const all = readStandIns(path);
  const kept = all.filter((r: LaneStandIn) => !(r.seat === seat && r.row === row.number && r.owner === owner));
  if (kept.length === all.length) return;
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(kept, null, 2)}\n`);
  renameSync(tmp, path);
}

function rowMention(row: OneShotRow): string {
  return `${row.key === "" ? "" : row.key}#${row.number}`;
}

const ceo = oneShotFactory({
  tag: "ceo-one-shot",
  flag: "workers.ceoOneShot",
  owner: "ceo",
  causes: ["ready-ceo-row-unclaimed"],
  briefRole: "ceo",
});

/** The flag's key in the host declaration, as `workers.ceoOneShot`. */
export const CEO_ONE_SHOT_FLAG = "workers.ceoOneShot";

/**
 * The causes of a ceo one-shot run, a SIBLING of `wake.ts`'s `SPAWN_CAUSES` and never a member of it.
 * `SPAWN_CAUSES` is the engineer pilot's, and its clean-cycle counter runs on it, so adding a cause there would change that counter.
 */
export const CEO_ONE_SHOT_SPAWN_CAUSES: readonly string[] = ceo.causes;

/** The role brief the spawned seat is sent to read; one of `SPAWN_BRIEF_ROLES`. */
export const CEO_ONE_SHOT_BRIEF_ROLE = "ceo";

/**
 * Whether the host declaration turns the ceo one-shot lane on: `workers.ceoOneShot` is exactly `true`. See {@link oneShotFactory}'s `enabled`, which this is.
 */
export const ceoOneShotEnabled = ceo.enabled;

/** Is this an order of a ceo one-shot run, as {@link withCeoOneShot} writes it? Addressed to `engineers` and carrying one of {@link CEO_ONE_SHOT_SPAWN_CAUSES}. */
export const isCeoOneShotOrder = ceo.isOrder;

/**
 * THE TICK'S ORDERS, with the gate's order for a ready `lane:ceo` PATH row turned into a ceo one-shot run's when the flag is ON.
 *
 * A DECISION row (see {@link isPathRow}) keeps the gate's order, and so does a row that cannot be read: `rowOf` and `readRow` are needed to ask, and without either the order is
 * not converted. With the flag OFF the SAME array comes back and no row is read.
 *
 * `wake.ts` converts the order before delivery, never in the gate. With the flag off no stand-in record is written. A row whose body cannot be read keeps the gate's order too (fail closed): the standing seat gets it, and the next tick asks again.
 *
 * @param orders the tick's orders, as the gate wrote them
 * @param opts the flag's reading and the questions a row must answer to be converted
 * @param opts.enabled the flag's reading; a parameter so a test hands it a stated value
 * @param opts.rowOf the row an order is about (`wake.ts`'s `rowRefOfOrder`); a parameter, so this module does not import the file that imports it
 * @param opts.readRow the row's body, one read (`wake.ts`'s `readRowForTier`); THROWS when it cannot, and that order keeps the gate's session
 * @param opts.rootFiles the tree's root files, as {@link isPathRow} takes them; a parameter so a test names its own, and the default is the project's `origin/main`
 */
export function withCeoOneShot<T extends { session: string; cause?: string; }>(orders: readonly T[], { enabled = ceoOneShotEnabled, rowOf, readRow, rootFiles }: {
  enabled?: () => boolean;
  rowOf?: (order: T) => OneShotRow | null;
  readRow?: (row: number, key?: string) => { body: string; };
  rootFiles?: Set<string>;
} = {}): readonly T[] {
  return ceo.withOneShot(orders, {
    enabled,
    admits: (order) => admitsPathRow(order, { rowOf, readRow, rootFiles }),
  });
}

function admitsPathRow<T>(order: T, { rowOf, readRow, rootFiles }: {
  rowOf?: (order: T) => OneShotRow | null;
  readRow?: (row: number, key?: string) => { body: string; };
  rootFiles?: Set<string>;
}): boolean {
  if (rowOf === undefined || readRow === undefined) return false;
  const row = rowOf(order);
  if (row === null) return false;
  return readsAsPathRow(readRow, row, rootFiles);
}

function readsAsPathRow(readRow: (row: number, key?: string) => { body: string; }, row: OneShotRow, rootFiles: Set<string> | undefined): boolean {
  try {
    return isPathRow(readRow(row.number, row.key).body, { rootFiles });
  } catch {
    return false;
  }
}

/**
 * Is this row one that carries a PATH to follow, not a decision for the ceo? Its `## Region` names files, and it does not say its deliverable is not a commit. A row with no Region
 * section, an empty one, or one that says its deliverable is not a commit is a DECISION: it stays with the standing seat (#914).
 *
 * @param body the row's body
 * @param opts the tree's root files, passed on to {@link declaredRegionFiles}
 * @param opts.rootFiles the root-level files of the tree, as `declaredRegionFiles` takes them; a parameter so a test names its own
 */
export function isPathRow(body: string, { rootFiles }: { rootFiles?: Set<string> } = {}): boolean {
  const files = declaredRegionFiles(body, { rootFiles });
  return files !== null && files.length > 0 && !declaresNoCommit(body);
}

/** What the spawn path asks of a ceo one-shot run. */
export type CeoOneShot = OneShot;

/**
 * @param readRow the row's body, one read; THROWS when it cannot (the order is then held: whether its Acceptance reaches the hardware is not known)
 * @param path where the records live; the host's by default, a parameter so a test hands it a temp file
 * @param write the writer of #947 (`lane-stand-in.ts`); a parameter so a test can count its calls
 */
export const createCeoOneShot: (opts: {
  readRow: (row: number, key?: string) => { body: string; };
  path?: string; now?: () => number; write?: typeof writeStandIn;
}) => CeoOneShot = ceo.create;
