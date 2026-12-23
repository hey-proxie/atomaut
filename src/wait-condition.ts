// @ts-check
/**
 * Relative imports only, like red-pr.ts, because work-gate.ts imports this file before any build. It shares the field list `WAIT_FIELDS` with waiting-condition.ts and nothing else.
 */

import { notBeforeDate, fleetHoldUntil } from "./waiting-condition.ts";
import { ANSWER_PREFIX, BLOCKED_LABEL, LANE_PREFIX, LANE_ANY_LABEL, NEEDS_CHAIRMAN_LABEL } from "./project-vocabulary.ts";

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

export type ReadableWait = { state: "closed" | "merged" | "labelled" | "unlabelled", label: string | null, repo: string | null, number: number, key: string, text: string };
export type ManualWait = { state: "manual", text: string };
export type UnreadableWait = { state: "unreadable", text: string };
export type NpmWait = { state: "published" | "latest-next", pkg: string, distTag: string, floor?: string, key: string, text: string };
export type TagWait = { state: "tagged", tag: string, key: string, text: string };
/**
 * `key` is how a reference is looked up in the facts: `#n` for this repository, `owner/repo#n` otherwise; `npm:<pkg>` for a package's dist-tags and `tag:<tag>` for a tag of this repository's remote.
 * A wait that names its condition clears the moment that condition is true, which a wait that names only a row cannot do.
 */
export type Wait = ReadableWait | NpmWait | TagWait | ManualWait | UnreadableWait;
export type RefFact = { state: "open" | "closed" | "merged", labels: string[], resolvedAt: number | null, changedAt: number | null };
/**
 * What the gate read about each referenced item. `releases` is what it read about each release fact: a package's dist-tags (`npm:<pkg>`) or whether a tag exists (`tag:<tag>`); a key ABSENT from it was not read, and that is an unknown, never "not published" and never "no tag". A reference ABSENT from `items` is one that could not be read, and that is an unknown, never "closed". `resolvedAt` is when the item closed or merged and `changedAt` its last update of any kind: a label condition is dated by the second, because the label changed no LATER than that and so the grace it earns is never too short. `null` when nothing dated it.
 */
export type WaitFacts = { items: Record<string, RefFact>, releases?: Record<string, Record<string, string> | boolean> };

const WAITING_FOR_LINE = /^[ \t]*#{0,6}[ \t]*Waiting-for:[ \t]*(.*?)[ \t]*$/;
const REFERENCE = /^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/;
const CLOSED_OR_MERGED = /^(closed|merged)[ \t]+(\S+)$/;
const LABEL_STATE = /^(labelled|unlabelled)[ \t]+(\S+)[ \t]+(\S+)$/;
const PUBLISHED = /^published[ \t]+(@[\w.-]+\/[\w.-]+|[\w.-]+)@([\w.-]+?)(?:[ \t]*>=[ \t]*(\d+\.\d+\.\d+))?$/;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?:\+[\w.-]+)?$/;
const LATEST_IS_NEXT = /^(@[\w.-]+\/[\w.-]+|[\w.-]+)[ \t]+latest[ \t]*=[ \t]*next$/;
const TAGGED = /^tagged[ \t]+([\w.@/+-]+)$/;
const FENCE = /^[ \t]*(```|~~~)/;

/**
 * @param wait the wait to test
 * @returns whether the wait names a row or a pull request, so it has a `number` and a `repo`
 */
export const isItemWait = (wait: Wait): wait is ReadableWait => ITEM_STATES.includes(wait.state);

/**
 * One open row or pull request as the wait readers see it. `blockers` are the numbers of the OPEN rows its native `blockedBy` edge names. `updatedAt` is epoch ms and the QUIET SINCE of the item, `null` when it was not read. `repoKey` and `repo` are set for an item of a repository other than the first (`owner/repo`, as the gate tagged it).
 */
export type WaitItem = { kind: "pr" | "row", number: number, repoKey?: string, repo?: string, labels: string[], body: string, comments: { body: string, createdAt: number }[], openBlockers: number, blockers?: number[], updatedAt: number | null };

/**
 * @param label a label: a `{ name }` object from `gh --json labels`, or a plain string in a fixture
 * @returns the label's name
 */
const labelName = (label: any): string => String(label?.name ?? label);

/**
 * @param raw the raw gh row, with its `comments`
 * @returns the comments, each with its body and creation time in epoch ms
 */
const commentsOf = (raw: any): { body: string; createdAt: number; }[] => (raw?.comments ?? []).map((c: any) => ({ body: String(c?.body ?? ""), createdAt: Date.parse(c?.createdAt ?? "") }));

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
  .filter((n: any) => String(n?.state ?? "OPEN").toUpperCase() === "OPEN" && Number.isInteger(Number(n?.number))).map((n: any) => Number(n.number));

/**
 * A raw `gh` row or pull request, as a `WaitItem`.
 * @param raw the raw `gh` row or pull request
 * @param kind whether it is a pull request or a row
 * @returns the item as the wait readers see it
 */
export function waitItemOf(raw: any, kind: "pr" | "row"): WaitItem {
  const updated = Date.parse(raw?.updatedAt ?? "");
  return {
    kind, number: Number(raw?.number), ...(raw?.repoKey && { repoKey: String(raw.repoKey) }), ...(raw?.repoKey && raw?.repo && { repo: String(raw.repo) }),
    labels: (raw?.labels ?? []).map(labelName), body: String(raw?.body ?? ""), comments: commentsOf(raw), openBlockers: openBlockersOf(raw),
    blockers: openBlockerNumbersOf(raw),
    updatedAt: Number.isFinite(updated) ? updated : null,
  };
}

/** A wait that stands although its condition is true. */
export type StaleWait = { item: WaitItem, wait: ReadableWait | NpmWait | TagWait, setter: string, remove: string[], resolvedAt: number | null };

/**
 * EVERY WAIT WHOSE CONDITION IS NOW TRUE WHILE THE WAIT STANDS. "Stands" is a wait FIELD still on the item: a `Waiting-for:` line
 * on an item nothing holds is a leftover and stops nothing. An unknown condition is never stale.
 * @param input the items, the facts they are read against, and the time
 * @param input.items the items whose waits are read
 * @param input.facts the WaitFacts the gate read
 * @param input.now the time the waits are read at, epoch ms
 * @returns the waits whose condition is true while they stand
 */
export function staleWaits({ items, facts, now }: { items: WaitItem[]; facts: WaitFacts; now: number; }): StaleWait[] {
  return items.flatMap((item) => {
    if (waitFieldsOf(item, now).length === 0) return [];
    return declaredWaitsOf(item).waits.flatMap((wait) => {
      if (wait.state === "manual" || wait.state === "unreadable" || conditionHolds(wait, facts) !== true) return [];
      const resolvedAt = resolvedAtOf(item, wait, facts);
      return [{ item, wait, setter: setterOf(item), remove: fieldsToRemove(item, wait, now), resolvedAt }];
    });
  });
}

/**
 * THE WAIT FIELDS THIS ITEM CARRIES, by `WAIT_FIELDS` kind, with the label that is the field where it is one.
 * A clock field counts only while it is still in the future, as `waitingOn` reads it.
 * @param item the item whose fields are read
 * @param now the time, epoch ms, that a clock field must still lie ahead of
 */
export function waitFieldsOf(item: WaitItem, now: number): { kind: string; label: string | null; }[] {
  const found: { kind: string; label: string | null; }[] = [];
  const future = (iso: string | null) => iso !== null && Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso) > now;
  if (future(notBeforeDate(item.body))) found.push({ kind: "Not-before", label: null });
  if (future(fleetHoldUntil(item.body))) found.push({ kind: "Fleet-hold-until", label: null });
  for (const label of item.labels) {
    if (label.startsWith("hold:")) found.push({ kind: "hold:*", label });
    else if (label.startsWith(ANSWER_PREFIX)) found.push({ kind: `${ANSWER_PREFIX}*`, label });
    else if (label === BLOCKED_LABEL) found.push({ kind: BLOCKED_LABEL, label });
    else if (label === PARKED_LABEL) found.push({ kind: PARKED_LABEL, label });
  }
  if (item.openBlockers > 0) found.push({ kind: "blockedBy", label: null });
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
  const labels = waitFieldsOf(item, now).flatMap((f) => (f.label ? [`the \`${f.label}\` label`] : []));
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
export function declaredWaitsOf(item: WaitItem): { waits: Wait[]; markedAt: number | null; } {
  const marked = item.comments.filter((c) => c.body.includes(WAIT_MARKER)).sort((a, b) => b.createdAt - a.createdAt)[0];
  if (marked) return { waits: parseWaits(marked.body).map((wait) => ownedBy(item, wait)), markedAt: Number.isFinite(marked.createdAt) ? marked.createdAt : null };
  return { waits: parseWaits(item.body).map((wait) => ownedBy(item, wait)), markedAt: null };
}

/**
 * EVERY `Waiting-for:` THE TEXT DECLARES, in order, as parsed waits. A value outside the grammar is `unreadable` and is KEPT, not
 * dropped: `Waiting-for: soon` is a wait that says nothing, and silence about it is the defect (`wait-without-reason`).
 * Only a line at the start of the text, outside a code fence, declares a wait, so quoting the grammar in prose or in a fence declares nothing.
 * @param text a row or PR body, or a hold marker comment
 */
export function parseWaits(text: string | null | undefined): Wait[] {
  return linesOutsideFences(String(text ?? "")).flatMap((line) => {
    const match = WAITING_FOR_LINE.exec(line);
    return match && match[1] !== "" ? [waitOf(match[1])] : [];
  });
}

/** @param value the text after `Waiting-for:` @returns {Wait} */
function waitOf(value: string): Wait {
  if (value === "manual") return { state: "manual", text: value };
  const release = releaseWaitOf(value);
  if (release) return release;
  const plain = CLOSED_OR_MERGED.exec(value);
  const labelled = LABEL_STATE.exec(value);
  const ref = referenceOf(plain ? plain[2] : labelled ? labelled[3] : "");
  if (!ref) return { state: "unreadable", text: value };
  if (plain) return { state: (plain[1] as "closed" | "merged"), label: null, text: value, ...ref };
  return { state: (labelled?.[1] as "labelled" | "unlabelled"), label: labelled?.[2] ?? null, text: value, ...ref };
}

/**
 * @param ref the reference text, `#n` or `owner/repo#n`
 * @returns the reference's repo, number and key, or null when the text is not one
 */
function referenceOf(ref: string): { repo: string | null; number: number; key: string; } | null {
  const match = REFERENCE.exec(ref);
  if (!match) return null;
  return { repo: match[1] ?? null, number: Number(match[2]), key: `${match[1] ?? ""}#${match[2]}` };
}

/**
 * @param value the text after `Waiting-for:`
 * @returns the release wait the value names, or null when it names no release
 */
function releaseWaitOf(value: string): NpmWait | TagWait | null {
  const published = PUBLISHED.exec(value);
  if (published) return { state: "published", pkg: published[1], distTag: published[2], ...(published[3] && { floor: published[3] }), key: `npm:${published[1]}`, text: value };
  const caughtUp = LATEST_IS_NEXT.exec(value);
  if (caughtUp) return { state: "latest-next", pkg: caughtUp[1], distTag: "next", key: `npm:${caughtUp[1]}`, text: value };
  const tagged = TAGGED.exec(value);
  return tagged ? { state: "tagged", tag: tagged[1], key: `tag:${tagged[1]}`, text: value } : null;
}

/**
 * @param text the text to split into lines
 * @returns the lines outside every fenced code block
 */
function linesOutsideFences(text: string): string[] {
  let fenced = false;
  return text.split("\n").filter((line) => {
    if (FENCE.test(line)) {
      fenced = !fenced;
      return false;
    }
    return !fenced;
  });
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
    return wait.floor === undefined || onTag === null ? onTag !== null : versionAtLeast(onTag, wait.floor);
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
const needsRemoving = (kind: string): boolean => WAIT_FIELDS.find((w) => w.kind === kind)?.selfClears === false;

/**
 * A pull request whose holds the gate may release: the sessions whose `hold:<session>` labels they are.
 */
export type HoldLift = { item: WaitItem, holders: string[], stale: StaleWait[] };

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
export function liftableHolds(stale: StaleWait[], now: number, declared: ReadonlySet<string> = new Set()): { lifts: HoldLift[]; remaining: StaleWait[]; } {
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
function gateLiftHolders(item: WaitItem, group: StaleWait[], { now, declared }: { now: number; declared: ReadonlySet<string>; }): string[] {
  const notLiftable = item.kind !== "pr" || (item.repoKey !== undefined && !declared.has(item.repoKey));
  if (notLiftable) return [];
  const everyWaitResolved = declaredWaitsOf(item).waits.length === group.length && group.every((s) => s.wait.state === "merged" || s.wait.state === "closed");
  const fields = waitFieldsOf(item, now).filter((f) => needsRemoving(f.kind));
  if (!everyWaitResolved || !fields.every((f) => f.kind === "hold:*")) return [];
  return fields.flatMap((f) => (f.label ? [f.label.slice("hold:".length)] : []));
}

/**
 * An item carrying a wait that does not clear itself and no readable condition. `atOnce` is a `parked` row and nothing else holding it: a park with no reason is the defect itself, so it is named without waiting out `MANUAL_WAIT_HOURS` .
 */
export type BareWait = { item: WaitItem, fields: string[], quietSince: number | null, atOnce: boolean };

/**
 * EVERY ITEM HOLDING A WAIT NOBODY SAID THE REASON FOR: a `hold:*`, `answer:*`, `parked` or blocked field (the kinds that do not clear
 * themselves) with no readable `Waiting-for:` and no `manual` one. `Waiting-for: soon` is here, never a pass. A `manual` wait is not
 * bare: it is counted by `manualWaits`.
 * @param input the items and the time they are read at
 * @param input.items the items whose waits are read
 * @param input.now the time the waits are read at, epoch ms
 * @returns the items holding a wait with no reason
 */
export function bareWaits({ items, now }: { items: WaitItem[]; now: number; }): BareWait[] {
  return items.flatMap((item) => {
    const needing = fieldsNeedingAReason(item, now);
    const { waits } = declaredWaitsOf(item);
    if (needing.length === 0 || waits.some((w) => w.state !== "unreadable")) return [];
    const atOnce = needing.every((f) => f.kind === PARKED_LABEL);
    return [{ item, fields: needing.map((f) => f.label ?? f.kind), quietSince: item.updatedAt, atOnce }];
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
function fieldsNeedingAReason(item: WaitItem, now: number): { kind: string; label: string | null; }[] {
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
export function manualWaits({ items, now }: { items: WaitItem[]; now: number; }): number {
  return items.filter((item) => waitFieldsOf(item, now).length > 0 && declaredWaitsOf(item).waits.some((w) => w.state === "manual")).length;
}

/**
 * Every distinct reference the items' readable waits name, with the repo `null` for this one: what the gate must read.
 * @param items the items whose waits name the references
 * @returns the references the gate must read
 */
export function referencesOf(items: WaitItem[]): { key: string; repo: string | null; number: number; }[] {
  const seen = new Map();
  for (const item of items) {
    declaredWaitsOf(item).waits.forEach((wait) => {
      if (isItemWait(wait)) seen.set(wait.key, { key: wait.key, repo: wait.repo, number: wait.number });
    });
  }
  return [...seen.values()];
}

/**
 * Every distinct RELEASE fact the items' waits name: a package's dist-tags or a tag of the remote, what the gate must read besides the items.
 * @param items the items whose waits name the releases
 * @returns the release facts the gate must read
 */
export function releaseReferencesOf(items: WaitItem[]): ({ key: string; kind: "npm"; pkg: string; } | { key: string; kind: "tag"; tag: string; })[] {
  const seen = new Map();
  for (const item of items) {
    declaredWaitsOf(item).waits.forEach((wait) => {
      if (wait.state === "tagged") seen.set(wait.key, { key: wait.key, kind: "tag", tag: wait.tag });
      else if (wait.state === "published" || wait.state === "latest-next") seen.set(wait.key, { key: wait.key, kind: "npm", pkg: wait.pkg });
    });
  }
  return [...seen.values()];
}

const DONE_WHEN_HEADING = /^[ \t]*#{1,6}[ \t]*done[- ]when\b/i;
const ANY_HEADING = /^[ \t]*#{1,6}[ \t]/;
const NUMBERED_CLAUSE = /^ {0,3}\d+[.)][ \t]/;
const WAITS_ON_DONE_WHEN = /^[ \t]*#{0,6}[ \t]*Waits-on-done-when:[ \t]*#?(\d+)\.(\d+)[ \t]*$/;

/**
 * IS THIS EDGE AN UMBRELLA EDGE? An edge onto a row of MORE THAN ONE done-when that names neither WHICH one it waits on (`Waits-on-done-when: <row>.<k>` with `k` a
 * clause the blocker has) nor a readable `Waiting-for:` condition in its place. A native edge clears when the blocker CLOSES, and says nothing about which of the
 * blocker's done-whens the holder needs: the rest of them are waited for too.
 * @param edge the holder's body and the row it waits on
 * @param edge.holderBody the body of the row that waits
 * @param edge.blocker the row it is blocked by
 * @param edge.blocker.number the row's number
 * @param edge.blocker.body the row's body
 * @returns the blocker's done-when count when the edge is an umbrella one
 */
export function umbrellaEdge({ holderBody, blocker }: { holderBody: string; blocker: { number: number; body: string; }; }): { doneWhens: number; } | null {
  const doneWhens = doneWhenCount(blocker.body);
  if (doneWhens < 2) return null;
  if (parseWaits(holderBody).some((w) => w.state !== "unreadable" && w.state !== "manual")) return null;
  const names = namedDoneWhens(holderBody).some((n) => n.row === blocker.number && n.clause >= 1 && n.clause <= doneWhens);
  return names ? null : { doneWhens };
}

/**
 * THE DONE-WHENS A HOLDER SAYS IT WAITS ON: `Waits-on-done-when: <row>.<k>` lines (a line at the start of the body, outside a fence, like `Waiting-for:`). It is the
 * spelling an edge added later with `gh issue edit --add-blocked-by` can carry, since a native edge names a row and nothing finer.
 * @param body the holder's body
 * @returns the done-whens it names, as row and clause numbers
 */
export function namedDoneWhens(body: string): { row: number; clause: number; }[] {
  return linesOutsideFences(String(body ?? "")).flatMap((line) => {
    const match = WAITS_ON_DONE_WHEN.exec(line);
    return match ? [{ row: Number(match[1]), clause: Number(match[2]) }] : [];
  });
}

/**
 * HOW MANY DONE-WHENS A ROW HAS: the numbered clauses under its `## Done-when` heading, `0` for a row with no such section. `0` is not "one":
 * a row that does not say is not an umbrella, and absence is not proof (a row of one done-when has nothing to choose between).
 * @param body the row's body
 * @returns the number of done-whens, `0` when there is no section
 */
export function doneWhenCount(body: string): number {
  let inSection = false;
  let count = 0;
  for (const line of linesOutsideFences(body)) {
    if (DONE_WHEN_HEADING.test(line)) inSection = true;
    else if (ANY_HEADING.test(line)) inSection = false;
    else if (inSection && NUMBERED_CLAUSE.test(line)) count += 1;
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
export const pastGrace = (at: number, now: number): boolean => now - at >= STALE_WAIT_GRACE_MINUTES * MS_PER_MINUTE;
