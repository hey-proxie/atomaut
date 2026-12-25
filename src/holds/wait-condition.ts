// @ts-check
/**
 * Relative imports only, like red-pr.ts, because work-gate.ts imports this file before any build. It shares the field list `WAIT_FIELDS` with waiting-condition.ts and nothing else.
 */

import { notBeforeDate, fleetHoldUntil } from "./waiting-condition.ts";
import { ANSWER_PREFIX, BLOCKED_LABEL, LANE_PREFIX, LANE_ANY_LABEL, NEEDS_CHAIRMAN_LABEL } from "../project/project-vocabulary.ts";
import { linesOutsideFences, parseWaits, type ReadableWait, type NpmWait, type TagWait, type Wait } from "../wait-condition/waiting-for-parsing.ts";
import type { StaleWait } from "./wait-condition.types.ts";
import type { HoldLift } from "./wait-condition.types.ts";
import type { BareWait } from "./wait-condition.types.ts";
import type { WaitFacts } from "./wait-condition.types.ts";
import type { WaitItem } from "./wait-condition.types.ts";
import type { CommentFact, DeclaredWaits, ItemReference, ItemsAtClock, LiftableHolds, LiftClock, NamedDoneWhen, ReleaseReference, StaleWaitsInput, UmbrellaEdge, UmbrellaInput, WaitField } from "./wait-condition.types.ts";

/** The label of a row held out of the queue on purpose; `work-gate.ts` exports the same string as `PARKED_LABEL`, restated because that file imports this one. */
export const PARKED_LABEL = "parked";

/** How long a `manual` hold, or a hold with no condition at all, is excused: a freeze of this length went unseen until a human found it. */
export const MANUAL_WAIT_HOURS = 4;
/**
 * How long a wait whose condition has become true may stand before `ceo` is told: 15 ticks of the 2-minute work tick, so the setter has its chance to act first.
 * A judgment, not a measured value.
 */
export const STALE_WAIT_GRACE_MINUTES = 30;
/** What a PR hold writes beside its label, because a label holds no text: the newest comment carrying this line is the hold's reason. */
export const WAIT_MARKER = "<!-- pr-hold-until -->";

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

/** The states a wait may name. `manual` is not one of them: it is the absence of a condition, said out loud. */
export const WAIT_STATES = Object.freeze(["closed", "merged", "labelled", "unlabelled", "published", "latest-next", "tagged"]);

/** The states that name an ITEM (a row or a pull request); the others name a release fact. */
const ITEM_STATES = Object.freeze(["closed", "merged", "labelled", "unlabelled"]);

/**
 * EVERY KIND OF WAIT FIELD THE GATE READS, and whether it CLEARS ITSELF. A clock and a `blockedBy` edge do: the date passes, GitHub
 * drops a closed blocker. `hold:*`, `answer:*` and `blocked` do NOT, so each needs a `Waiting-for:` condition, and an item carrying one
 * without it is `wait-without-reason`. A field alone says THAT something waits and never WHAT for, so a wait outlives its reason
 * unless it names its condition. `parked` clears only when somebody takes it off, so the stall signals read it like a `hold:*`.
 *
 * The gate lifts a pull request's `hold:*` once every `Waiting-for:` it declares is `merged` or `closed` and true (`liftableHolds`).
 * A session lifts everything else.
 */
export const WAIT_FIELDS = Object.freeze([
  { kind: "Not-before", selfClears: true },
  { kind: "Fleet-hold-until", selfClears: true },
  { kind: "hold:*", selfClears: false },
  { kind: `${ANSWER_PREFIX}*`, selfClears: false },
  { kind: BLOCKED_LABEL, selfClears: false },
  { kind: PARKED_LABEL, selfClears: false },
  { kind: "blockedBy", selfClears: true },
]);

export { parseWaits } from "../wait-condition/waiting-for-parsing.ts";
export type { ReadableWait, ManualWait, UnreadableWait, NpmWait, TagWait, Wait } from "../wait-condition/waiting-for-parsing.ts";

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?:\+[\w.-]+)?$/;

/**
 * @param wait the wait to test
 * @returns whether the wait names a row or a pull request, so it has a `number` and a `repo`
 */
export const isItemWait = (wait: Wait): wait is ReadableWait => ITEM_STATES.includes(wait.state);

/**
 * @param label a label: a `{ name }` object from `gh --json labels`, or a plain string in a fixture
 * @returns the label's name
 */
const labelName = (label: any): string => String(label?.name ?? label);

/**
 * @param raw the raw gh row, with its `comments`
 * @returns the comments, each with its body and creation time in epoch ms
 */
const commentsOf = (raw: any): CommentFact[] => (raw?.comments ?? []).map((c: any) => ({ body: String(c?.body ?? ""), createdAt: Date.parse(c?.createdAt ?? "") }));

/**
 * @param raw the raw gh row, with its `blockedBy` edges
 * @returns the blockers GitHub still lists as open: a closed one is a condition that has cleared
 */
const openBlockersOf = (raw: any): number => (raw?.blockedBy?.nodes ?? []).filter((n: any) => String(n?.state ?? "OPEN").toUpperCase() === "OPEN").length;

/**
 * @param raw the raw gh row, with its `blockedBy` edges
 * @returns the numbers of the open blockers, for a reader that must know WHICH row an edge names
 */
const openBlockerNumbersOf = (raw: any): number[] => (raw?.blockedBy?.nodes ?? [])
  .filter((n: any) => String(n?.state ?? "OPEN").toUpperCase() === "OPEN" && Number.isSafeInteger(Number(n?.number))).map((n: any) => Number(n.number));

/**
 * A raw `gh` row or pull request, as a `WaitItem`.
 * @param raw the raw `gh` row or pull request
 * @param kind whether it is a pull request or a row
 * @returns the item as the wait readers see it
 */
export function waitItemOf(raw: any, kind: "pr" | "row"): WaitItem {
  const updated = Date.parse(raw?.updatedAt ?? "");
  return {
    kind, number: Number(raw?.number), ...(raw?.repoKey && { repoKey: String(raw.repoKey) }), ...(raw?.repoKey && raw.repo && { repo: String(raw.repo) }),
    labels: (raw?.labels ?? []).map(labelName), body: String(raw?.body ?? ""), comments: commentsOf(raw), openBlockers: openBlockersOf(raw),
    blockers: openBlockerNumbersOf(raw),
    updatedAt: Number.isFinite(updated) ? updated : null,
  };
}

/**
 * EVERY WAIT WHOSE CONDITION IS NOW TRUE WHILE THE WAIT STANDS. "Stands" is a wait FIELD still on the item: a `Waiting-for:` line
 * on an item nothing holds is a leftover and stops nothing. An unknown condition is never stale.
 * @param input the items, the facts they are read against, and the time
 * @param input.items the items whose waits are read
 * @param input.facts the WaitFacts the gate read
 * @param input.now the time the waits are read at, epoch ms
 * @returns the waits whose condition is true while they stand
 */
export function staleWaits({ items, facts, now }: StaleWaitsInput): StaleWait[] {
  return items.flatMap((item) => {
    if (waitFieldsOf(item, now).length === 0) return [];
    return declaredWaitsOf(item).waits.flatMap((wait) => {
      if (wait.state === "manual" || wait.state === "unreadable" || conditionHolds(wait, facts) !== true) return [];
      const resolvedAt = resolvedAtOf(item, wait, facts);
      return { item, wait, setter: setterOf(item), remove: fieldsToRemove(item, wait, now), resolvedAt };
    });
  });
}

/**
 * THE WAIT FIELDS THIS ITEM CARRIES, by `WAIT_FIELDS` kind, with the label that is the field where it is one.
 * A clock field counts only while it is still in the future, as `waitingOn` reads it.
 * @param item the item whose fields are read
 * @param now the time, epoch ms, that a clock field must still lie ahead of
 */
export function waitFieldsOf(item: WaitItem, now: number): WaitField[] {
  const found: WaitField[] = [];
  const isFuture = (iso: string | null) => iso !== null && Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso) > now;
  if (isFuture(notBeforeDate(item.body))) found.push({ kind: "Not-before", label: null });
  if (isFuture(fleetHoldUntil(item.body))) found.push({ kind: "Fleet-hold-until", label: null });
  found.push(...labelWaitFieldsOf(item.labels));
  if (item.openBlockers > 0) found.push({ kind: "blockedBy", label: null });
  return found;
}

function labelWaitFieldsOf(labels: string[]): WaitField[] {
  const found: WaitField[] = [];
  for (const label of labels) {
    if (label.startsWith("hold:")) found.push({ kind: "hold:*", label });
    else if (label.startsWith(ANSWER_PREFIX)) found.push({ kind: `${ANSWER_PREFIX}*`, label });
    else if (label === BLOCKED_LABEL) found.push({ kind: BLOCKED_LABEL, label });
    else if (label === PARKED_LABEL) found.push({ kind: PARKED_LABEL, label });
  }
  return found;
}

/**
 * THE EXACT FIELDS TO REMOVE, one instruction each: the `Waiting-for:` line, and every wait field that does not clear itself.
 * @param item the item the wait stands on
 * @param wait the wait whose condition is true
 * @param now the time, epoch ms, the fields are read at
 * @returns one removal instruction per field
 */
export function fieldsToRemove(item: WaitItem, wait: Wait, now: number): string[] {
  const labels = waitFieldsOf(item, now).flatMap((f) => (f.label ? `the \`${f.label}\` label` : []));
  return [`the \`Waiting-for: ${wait.text}\` line (or the hold marker comment carrying it)`, ...labels];
}

/**
 * WHO MUST REMOVE THE WAIT: the session whose `hold:` label it is; else the row's lane owner; else `product-manager`, the first
 * reader for rows and process (`org-routing-and-timers.md`). `lane:any` is nobody's.
 * @param item the item the wait stands on
 * @returns the session that must remove the wait
 */
export function setterOf(item: WaitItem): string {
  const hold = item.labels.find((label) => label.startsWith("hold:"));
  if (hold) return hold.slice("hold:".length);
  const lane = item.labels.find((label) => label.startsWith(LANE_PREFIX) && label !== LANE_ANY_LABEL);
  return lane ? lane.slice(LANE_PREFIX.length) : "product-manager";
}

/**
 * THE WAITS AN ITEM DECLARES: the newest hold-marker comment's if it has one (the PR's hold, said at the time it was taken, and
 * newer than the body), else the body's.
 * @param item the item whose waits are read
 * @returns the waits, and when the marker comment was made, in epoch ms
 */
export function declaredWaitsOf(item: WaitItem): DeclaredWaits {
  const marked = item.comments.filter((c) => c.body.includes(WAIT_MARKER)).toSorted((a, b) => b.createdAt - a.createdAt)[0];
  if (marked) return { waits: parseWaits(marked.body).map((wait) => ownedBy(item, wait)), markedAt: Number.isFinite(marked.createdAt) ? marked.createdAt : null };
  return { waits: parseWaits(item.body).map((wait) => ownedBy(item, wait)), markedAt: null };
}

/**
 * A BARE `#n` NAMES THE ITEM'S OWN REPOSITORY, not the first one's: `merged #148` on an `agent-org` pull request means `agent-org#148`, whose state differs
 * from `a11ign/a11ign#148`'s, and reading it against the first would lift or keep a hold on the wrong repository's answer. An item of the first repository carries no
 * `repo`, so its waits read exactly as before.
 * @param item the item the wait belongs to
 * @param wait the wait as parsed
 * @returns the wait, keyed to the item's own repository
 */
function ownedBy(item: WaitItem, wait: Wait): Wait {
  if (item.repo === undefined || !isItemWait(wait) || wait.repo !== null) return wait;
  return { ...wait, repo: item.repo, key: `${item.repo}#${wait.number}` };
}

/**
 * HAS THE CONDITION THIS WAIT NAMES BECOME TRUE? `true` is "the reason is gone", `false` is "it still stands", and `null` is "cannot
 * say": a reference nobody read, a `manual` wait, one outside the grammar. NEVER read `null` as true or as false: a refused read is a
 * stated unknown, and treating it as resolved would release a freeze on a 403.
 *
 * `merged` on an item that closed UNMERGED is `false`, not `true`: the condition can no longer come true, which is a different
 * defect (a wait that will never end) and is not decided here.
 * @param wait the wait whose condition is read
 * @param facts the WaitFacts the gate read
 * @returns whether the condition holds, or null when it cannot be read
 */
export function conditionHolds(wait: Wait, facts: WaitFacts): boolean | null {
  if (wait.state === "manual" || wait.state === "unreadable") return null;
  if (!isItemWait(wait)) return releaseHolds(wait, facts);
  const fact = Object.hasOwn(facts.items, wait.key) ? facts.items[wait.key] : null;
  if (fact === null) return null;
  if (wait.state === "closed") return fact.state !== "open";
  if (wait.state === "merged") return fact.state === "merged";
  const has = fact.labels.includes(wait.label ?? "");
  return wait.state === "labelled" ? has : !has;
}

/**
 * A RELEASE FACT, READ OFF THE FACTS THE TICK GATHERED. `published` is a version on that dist-tag; `latest = next` is both dist-tags naming
 * the SAME version (and so false while `next` is ahead, the state a release channel sits in until qualification promotes it).
 * A release is read from the registry or the remote, never from a workflow's log. A `>= x.y.z` floor says which version counts, since a wait with no
 * floor is true for any version on the tag. A version that cannot be compared is an unknown, never true.
 * @param wait the release wait
 * @param facts the WaitFacts the gate read
 * @returns whether the release holds, or null when the fact was not read
 */
function releaseHolds(wait: NpmWait | TagWait, facts: WaitFacts): boolean | null {
  const fact = facts.releases !== undefined && Object.hasOwn(facts.releases, wait.key) ? facts.releases[wait.key] : null;
  if (wait.state === "tagged") return typeof fact === "boolean" ? fact : null;
  if (fact === null || typeof fact !== "object") return null;
  const version = (tag: string) => (typeof fact[tag] === "string" && fact[tag] !== "" ? fact[tag] : null);
  if (wait.state === "published") {
    const onTag = version(wait.distTag);
    return onTag === null || wait.floor === undefined ? onTag !== null : versionAtLeast(onTag, wait.floor);
  }
  return version("latest") !== null && version("latest") === version("next");
}

/**
 * WHETHER A VERSION IS AT LEAST A FLOOR, by `major.minor.patch`; a PRERELEASE sorts below the release it precedes (`0.2.0-next.1` is below `0.2.0`).
 * @param version the version to test, as `x.y.z` with an optional prerelease
 * @param floor the version it must reach, as `x.y.z`
 * @returns whether it is at least the floor, or null when either is not a version
 */
export function versionAtLeast(version: string, floor: string): boolean | null {
  const versionMatch = SEMVER.exec(version);
  const floorMatch = SEMVER.exec(floor);
  if (!versionMatch || !floorMatch) return null;
  for (const part of [1, 2, 3]) {
    const difference = Number(versionMatch[part]) - Number(floorMatch[part]);
    if (difference !== 0) return difference > 0;
  }
  return versionMatch[4] === undefined;
}

/**
 * WHEN A TRUE CONDITION BECAME TRUE, as far as anything dated it. A release fact carries no date of its own (the dist-tags say WHICH version, not since when), so it is
 * dated by the item's last update, the same bound a label condition uses: the item changed no EARLIER than the wait was written, so the grace it earns is never too short.
 * @param item the item the wait stands on
 * @param wait the wait whose condition is true
 * @param facts the WaitFacts the gate read
 * @returns the time the condition became true, in epoch ms, or null when nothing dated it
 */
function resolvedAtOf(item: WaitItem, wait: Wait, facts: WaitFacts): number | null {
  if (!isItemWait(wait)) return item.updatedAt;
  const fact = facts.items[wait.key];
  return wait.state === "labelled" || wait.state === "unlabelled" ? fact.changedAt : fact.resolvedAt;
}

/**
 * @param kind the wait field's kind, as `WAIT_FIELDS` names it
 * @returns whether the wait field is one somebody must remove (`selfClears: false`)
 */
const isNeedingRemoval = (kind: string): boolean => WAIT_FIELDS.find((w) => w.kind === kind)?.selfClears === false;

/**
 * THE STALE WAITS THE GATE ENDS ITSELF, AND THE ONES IT LEAVES TO A SESSION. A stale wait is lifted by the gate only when removing the
 * `hold:*` label(s) IS the whole remedy, which is when ALL of these hold: the item is a PULL REQUEST of the first repository or of one the project
 * DECLARES (`pr-hold.ts` releases it, aimed at the repository by key); EVERY `Waiting-for:` it declares is `merged` or `closed` and true (one still open, a label condition, or a
 * line the gate could not read keeps the hold, because the hold may be waiting for that one); and the only wait fields that need removing are
 * `hold:*` (an `answer:*` label's removal IS the answer, and `blocked` has no referent, so an item carrying either stays with a session whole).
 * @param stale the list of StaleWait
 * @param now the time the waits are read at, epoch ms
 * @param [declared] the repository keys the project declares besides the first; none by default, so a keyed item is not lifted unless the caller says it is declared
 */
export function liftableHolds(stale: StaleWait[], now: number, declared: ReadonlySet<string> = new Set()): LiftableHolds {
  const byItem: Map<WaitItem, StaleWait[]> = new Map();
  for (const entry of stale) byItem.set(entry.item, [...(byItem.get(entry.item) ?? []), entry]);
  const lifts: HoldLift[] = [];
  for (const [item, group] of byItem) {
    const holders = gateLiftHolders(item, group, { now, declared });
    if (holders.length > 0) lifts.push({ item, holders, stale: group });
  }
  const lifted = new Set(lifts.map((lift) => lift.item));
  return { lifts, remaining: stale.filter((entry) => !lifted.has(entry.item)) };
}

/**
 * @param item the pull request the stale waits belong to
 * @param group the stale waits of that item
 * @param io the time and the repository keys the project declares
 * @param io.now the time the waits are read at, epoch ms
 * @param io.declared the repository keys the project declares besides the first
 * @returns the sessions to release, empty when the gate must not lift this item
 */
function gateLiftHolders(item: WaitItem, group: StaleWait[], { now, declared }: LiftClock): string[] {
  const isNotLiftable = item.kind !== "pr" || (item.repoKey !== undefined && !declared.has(item.repoKey));
  if (isNotLiftable) return [];
  const isEveryWaitResolved = declaredWaitsOf(item).waits.length === group.length && group.every((s) => s.wait.state === "merged" || s.wait.state === "closed");
  const fields = waitFieldsOf(item, now).filter((f) => isNeedingRemoval(f.kind));
  if (!isEveryWaitResolved || fields.some((f) => f.kind !== "hold:*")) return [];
  return fields.flatMap((f) => (f.label ? [f.label.slice("hold:".length)] : []));
}

/**
 * EVERY ITEM HOLDING A WAIT NOBODY SAID THE REASON FOR: a `hold:*`, `answer:*`, `parked` or blocked field (the kinds that do not clear
 * themselves) with no readable `Waiting-for:` and no `manual` one. `Waiting-for: soon` is here, never a pass. A `manual` wait is not
 * bare: it is counted by `manualWaits`.
 * @param input the items and the time they are read at
 * @param input.items the items whose waits are read
 * @param input.now the time the waits are read at, epoch ms
 * @returns the items holding a wait with no reason
 */
export function bareWaits({ items, now }: ItemsAtClock): BareWait[] {
  return items.flatMap((item) => {
    const needing = fieldsNeedingAReason(item, now);
    const { waits } = declaredWaitsOf(item);
    if (needing.length === 0 || waits.some((w) => w.state !== "unreadable")) return [];
    const isAtOnce = needing.every((f) => f.kind === PARKED_LABEL);
    return { item, fields: needing.map((f) => f.label ?? f.kind), quietSince: item.updatedAt, atOnce: isAtOnce };
  });
}

/**
 * THE WAIT FIELDS THAT NEED A REASON, `parked` only when it stands alone without one. A park is excused by any other thing that says why the row is held: another wait field
 * (named in its own right), a `Not-before:` the gate can read (past or future: a passed date is `unpark-satisfied`'s to act on, not a park without reason), or `needs:chairman`
 * (the chairman's brief is the reason).
 * @param item the item whose fields are read
 * @param now the time, epoch ms
 * @returns the fields that need a reason
 */
function fieldsNeedingAReason(item: WaitItem, now: number): WaitField[] {
  const needing = waitFieldsOf(item, now).filter((f) => !WAIT_FIELDS.find((w) => w.kind === f.kind)?.selfClears);
  const others = waitFieldsOf(item, now).filter((f) => f.kind !== PARKED_LABEL);
  const excused = others.length > 0 || notBeforeDate(item.body) !== null || item.labels.includes(NEEDS_CHAIRMAN_LABEL);
  return excused ? needing.filter((f) => f.kind !== PARKED_LABEL) : needing;
}

/**
 * @param input the items and the time they are read at
 * @param input.items the items whose waits are counted
 * @param input.now the time the waits are read at, epoch ms
 * @returns how many items stand on a `manual` wait, which is COUNTED
 */
export function manualWaits({ items, now }: ItemsAtClock): number {
  return items.filter((item) => waitFieldsOf(item, now).length > 0 && declaredWaitsOf(item).waits.some((w) => w.state === "manual")).length;
}

/**
 * Every distinct reference the items' readable waits name, with the repo `null` for this one: what the gate must read.
 * @param items the items whose waits name the references
 * @returns the references the gate must read
 */
export function referencesOf(items: WaitItem[]): ItemReference[] {
  const seen = new Map();
  const waits = items.flatMap((item) => declaredWaitsOf(item).waits);
  for (const wait of waits) {
    if (isItemWait(wait)) seen.set(wait.key, { key: wait.key, repo: wait.repo, number: wait.number });
  }
  return seen.values().toArray();
}

/**
 * Every distinct RELEASE fact the items' waits name: a package's dist-tags or a tag of the remote, what the gate must read besides the items.
 * @param items the items whose waits name the releases
 * @returns the release facts the gate must read
 */
export function releaseReferencesOf(items: WaitItem[]): ReleaseReference[] {
  const seen = new Map();
  const waits = items.flatMap((item) => declaredWaitsOf(item).waits);
  for (const wait of waits) {
    if (wait.state === "tagged") seen.set(wait.key, { key: wait.key, kind: "tag", tag: wait.tag });
    else if (wait.state === "published" || wait.state === "latest-next") seen.set(wait.key, { key: wait.key, kind: "npm", pkg: wait.pkg });
  }
  return seen.values().toArray();
}

const DONE_WHEN_HEADING = /^[ \t]*#{1,6}[ \t]*done[- ]when\b/i;
const ANY_HEADING = /^[ \t]*#{1,6}[ \t]/;
const NUMBERED_CLAUSE = /^ {0,3}\d+[.)][ \t]/;
const WAITS_ON_DONE_WHEN = /^[ \t]*#{0,6}[ \t]*Waits-on-done-when:[ \t]*#?(\d+)\.(\d+)[ \t]*$/;

/**
 * IS THIS EDGE AN UMBRELLA EDGE? An edge onto a row of MORE THAN ONE done-when that names neither WHICH one it waits on (`Waits-on-done-when: <row>.<k>` with `k` a
 * clause the blocker has) nor a readable `Waiting-for:` condition in its place. A native edge clears when the blocker CLOSES, and says nothing about which of the
 * blocker's done-whens the holder needs: the rest of them are waited for too.
 * @param input the holder's body and the row it is blocked by
 * @param input.holderBody the body of the row that waits
 * @param input.blocker the row it is blocked by
 * @param input.blocker.number the row's number
 * @param input.blocker.body the row's body
 * @returns the blocker's done-when count when the edge is an umbrella one
 */
export function umbrellaEdge(input: UmbrellaInput): UmbrellaEdge | null {
  const { holderBody, blocker } = input;
  const doneWhens = doneWhenCount(blocker.body);
  if ((doneWhens < 2) || parseWaits(holderBody).some((w) => w.state !== "unreadable" && w.state !== "manual")) return null;
  const isNames = namedDoneWhens(holderBody).some((n) => n.row === blocker.number && n.clause >= 1 && n.clause <= doneWhens);
  return isNames ? null : { doneWhens };
}

/**
 * THE DONE-WHENS A HOLDER SAYS IT WAITS ON: `Waits-on-done-when: <row>.<k>` lines (a line at the start of the body, outside a fence, like `Waiting-for:`). It is the
 * spelling an edge added later with `gh issue edit --add-blocked-by` can carry, since a native edge names a row and nothing finer.
 * @param body the holder's body
 * @returns the done-whens it names, as row and clause numbers
 */
export function namedDoneWhens(body: string = ""): NamedDoneWhen[] {
  return linesOutsideFences(body).flatMap((line) => {
    const match = WAITS_ON_DONE_WHEN.exec(line);
    return match ? { row: Number(match[1]), clause: Number(match[2]) } : [];
  });
}

/**
 * HOW MANY DONE-WHENS A ROW HAS: the numbered clauses under its `## Done-when` heading, `0` for a row with no such section. `0` is not "one":
 * a row that does not say is not an umbrella, and absence is not proof (a row of one done-when has nothing to choose between).
 * @param body the row's body
 * @returns the number of done-whens, `0` when there is no section
 */
export function doneWhenCount(body: string): number {
  let isInSection = false;
  let count = 0;
  for (const line of linesOutsideFences(body)) {
    if (DONE_WHEN_HEADING.test(line)) isInSection = true;
    else if (ANY_HEADING.test(line)) isInSection = false;
    else if (isInSection && NUMBERED_CLAUSE.test(line)) count += 1;
  }
  return count;
}

/**
 * @param at the time, epoch ms, the hours are counted from
 * @param now the time, epoch ms, the hours are counted to
 * @returns hours between them, never negative
 */
export const hoursSince = (at: number, now: number): number => Math.max(0, now - at) / MS_PER_HOUR;

/**
 * @param at the time, epoch ms, the condition became true
 * @param now the time, epoch ms
 * @returns whether the grace after a condition became true has passed
 */
export const isPastGrace = (at: number, now: number): boolean => now - at >= STALE_WAIT_GRACE_MINUTES * MS_PER_MINUTE;
export type { WaitFacts } from "./wait-condition.types.ts";
