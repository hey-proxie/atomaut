/**
 * Resolves the row a declaration names, and the row it waits on, against the trackers the project declares, and checks a `done` reading against that row. A reference that does not name its tracker is refused, never defaulted to another tracker's row.
 */
import { claimRecordOf } from "../claims/claim-record.ts";
import { rows } from "../plugins/rows.ts";
import { withoutKeys } from "../lib/values/without-keys.ts";
import type { Declaration, DoneWhenReading, Gh, Refusal, RowLook } from "./index.types.ts";
import { failureLine } from "./command-output.ts";
import type {
  CandidatesArguments, CandidatesOutcome, ChosenRowArguments, ClosedRowArguments, DoneItemsArguments, DoneItemsOutcome, FoundRow, HeldRow, ReadingCheck, ReadingsOutcome,
  ResolveBlockedOutcome, ResolveDoneDependencies, ResolveDoneOutcome, ResolveRowRefDependencies, ResolvedRowRef, RowLookupArguments, RowLookupOutcome, RowReadDependencies, RowRef,
  RefusedOutcome, TrackerRef, TrackersNamedOutcome,
} from "./row-resolution.types.ts";

/**
 * The real {@link RowLook}: the code host reads the row in one call, where "no such issue" is `null` and any other failure throws.
 * @param gh the code host's runner
 */
export function ghRowLook(gh: Gh): RowLook {
  return (repository, number) => rows().rowWithCommentsOf({ repo: repository, number, run: gh });
}

/**
 * The closing comment: every Done-when item, and the comment that holds its reading, so the close is the claimant's own reading and anyone can check it.
 * @param session the session that closed the row
 * @param items the Done-when texts, in order
 * @param met the items read as met, each with the comment that holds it
 */
export function closingComment(session: string, items: string[], met: DoneWhenReading[]): string {
  const lines = items.map((text, index) => {
    const read = met.find((one) => one.item === index + 1);
    return `${index + 1}. ${text} — read as met in ${read?.comment ?? "(no reading)"}`;
  });
  return [`Closed by \`${session}\`: its claim names no pull request (\`Claimed-nothing:\`), and every Done-when item is read as met:`, ...lines].join("\n");
}

/**
 * THE ROW A `done <row> --met=...` CLOSES, RESOLVED, AND ITS READING CHECKED. Refused by name (nothing is written, nothing is closed) unless the held
 * row's claim is `Claimed-nothing:` (a row with a pull request closes by its merge, never by a reading), every Done-when item is covered, and each
 * comment named is one the row actually carries. `items` are the Done-when texts, in order, for {@link closingComment}.
 * @param declaration from {@link parseDeclaration}, `done` with `met` only
 * @param dependencies the trackers, the row reader, the session label and the Done-when reader
 * @param dependencies.trackers the declared trackers
 * @param dependencies.look reads one row of one tracker
 * @param dependencies.sessionLabel the claim label of the session
 * @param dependencies.doneWhenOf reads the Done-when item texts of a row body
 */
export function resolveDone(declaration: Declaration, dependencies: ResolveDoneDependencies): ResolveDoneOutcome {
  const number = declaration.row as number;
  const held = resolveRowRef({ number, rowKey: declaration.rowKey }, { ...dependencies, role: "held" });
  if ("refused" in held) return held;
  const done = doneItemsOf(held, { number, dependencies });
  if ("refused" in done) return done;
  const reading = readingsOf(declaration.met ?? [], { items: done.items, held, number });
  if ("refused" in reading) return reading;
  return { declaration: { session: declaration.session, state: "done", at: declaration.at, row: number, repo: held.repo, met: reading.met }, items: done.items };
}

function doneItemsOf(held: HeldRow, { number, dependencies }: DoneItemsArguments): DoneItemsOutcome {
  const claim = claimRecordOf(held.comments);
  if (claim === null || !claim.nothing) {
    return refusal("no-claim", `#${number} of ${held.repo} is not claimed under \`Claimed-nothing:\`: a row with a pull request closes by that pull request's merge, and \`done <row> --met\` closes only a row claimed with no pull request`);
  }
  const items = dependencies.doneWhenOf(held.body);
  if (items.length === 0) return refusal("unmet-done-when", `#${number} of ${held.repo} has no Done-when items, so there is nothing a reading can say is met`);
  return { items };
}

function readingsOf(reads: DoneWhenReading[], check: ReadingCheck): ReadingsOutcome {
  const met: DoneWhenReading[] = [];
  for (const read of reads) {
    const refused = addReadingOf(met, read, check);
    if (refused !== null) return { refused };
  }
  const unmet = check.items.map((text, i) => ({ item: i + 1, text })).filter(({ item }) => met.every((one) => one.item !== item));
  if (unmet.length > 0) return refusal("unmet-done-when", `not closed: ${unmet.map(({ item, text }) => `Done-when ${item} (${text}) has no reading`).join("; ")}. A row closes only when every item is read as met`);
  return { met };
}

function addReadingOf(met: DoneWhenReading[], read: DoneWhenReading, check: ReadingCheck): Refusal | null {
  const reading = readingOf(read, check);
  if ("refused" in reading) return reading.refused;
  met.push(reading);
  return null;
}

function readingOf(read: DoneWhenReading, { items, held, number }: ReadingCheck): DoneWhenReading | RefusedOutcome {
  if (read.item > items.length) return refusal("bad-met", `Done-when ${read.item} is not an item: #${number} has ${items.length}`);
  const comment = held.comments.find((c) => c.id === read.comment || c.url === read.comment);
  if (comment === undefined) return refusal("unknown-comment", `${read.comment} is not a comment on #${number} of ${held.repo}, so it cannot hold the reading of Done-when ${read.item}`);
  return { item: read.item, comment: comment.url };
}


/**
 * THE ROWS A `blocked` DECLARATION NAMES, RESOLVED: the row it is about (`row`), and the row it waits on when given `--on`. The waited-on row is
 * resolved the same way and is refused by name when it is closed or is the row itself, since a block on that row waits on nothing.
 * @param declaration from {@link parseDeclaration}, `blocked` only
 * `comments` are the held row's comments, read in the same call as its state, for {@link applyBlocked}'s ruling check.
 * @param dependencies the trackers, the row reader and the session label
 * @param dependencies.trackers the declared trackers
 * @param dependencies.look reads one row of one tracker
 * @param dependencies.sessionLabel the claim label of the session
 */
export function resolveBlockedRow(declaration: Declaration, dependencies: RowReadDependencies): ResolveBlockedOutcome {
  const number = declaration.row as number;
  const held = resolveRowRef({ number, rowKey: declaration.rowKey }, { ...dependencies, role: "held" });
  if ("refused" in held) return held;
  const rest = withoutKeys(declaration, "rowKey", "onKey");
  if (declaration.on === undefined) return { declaration: { ...rest, repo: held.repo }, comments: held.comments };
  const waitsOn = resolveRowRef({ number: declaration.on, rowKey: declaration.onKey }, { ...dependencies, role: "on" });
  if ("refused" in waitsOn) return waitsOn;
  if (declaration.on === number && waitsOn.repo === held.repo) return { refused: { refused: "on-self", why: `--on=${declaration.on} is the row itself: a row cannot wait on its own edge, so nothing is written` } };
  return { declaration: { ...rest, repo: held.repo, onRepo: waitsOn.repo }, comments: held.comments };
}

/**
 * ONE ROW REFERENCE, RESOLVED AND NEVER DEFAULTED (a11ign/a11ign#460 was labelled by the unmodified command, which wrote the FIRST tracker's row
 * of that number, a row closed a month earlier). The tracker is, in this order: the one the reference NAMES (`agent-org#460`, by key or
 * `owner/name`); else the only declared tracker that has a row of that number; else, where several do, the one whose row carries the claim's own
 * session label; else a refusal naming every candidate, because a number alone is not an address. A CLOSED row is refused by state.
 * `role` says which of the declaration's two rows this is, so the refusal names the right one: `held` is the row the worker holds (the label would
 * wake a reader who cannot act, and it has to be reopened by a person), `on` is the row it waits on (a `blockedBy` edge to a finished row waits on nothing).
 * @param ref the row number, and the tracker key as typed when one is given
 * @param ref.number the row's number
 * @param ref.rowKey the tracker key as typed, when one is given
 * @param dependencies the trackers and the row reader the reference is resolved with
 * @param dependencies.trackers the declared trackers
 * @param dependencies.look reads one row of one tracker
 * @param dependencies.sessionLabel the claim label of the session that declares
 * @param dependencies.role whether the row is the held one or the one waited on
 */
function resolveRowRef(ref: RowRef, { trackers, look, sessionLabel, role }: ResolveRowRefDependencies): ResolvedRowRef {
  const scope = trackersNamed(ref, trackers);
  if ("refused" in scope) return scope;
  const read = readCandidates({ candidates: scope.trackers, look, number: ref.number });
  if ("refused" in read) return read;
  if (read.found.length === 0) return refusal("no-such-row", `no row #${ref.number} in ${scope.trackers.map((tracker) => tracker.repo).join(" or ")}; name it as \`<tracker key>#${ref.number}\` if it is in another tracker`);
  const chosen = chosenRow({ found: read.found, number: ref.number, sessionLabel });
  if ("refused" in chosen) return chosen;
  if (chosen.row.state !== "OPEN") return closedRowRefusal({ tracker: chosen.tracker, state: chosen.row.state, number: ref.number, role });
  return { repo: chosen.tracker.repo, comments: chosen.row.comments ?? [], body: chosen.row.body ?? "" };
}

function trackersNamed(ref: RowRef, trackers: readonly TrackerRef[]): TrackersNamedOutcome {
  if (ref.rowKey === undefined) return { trackers: [...trackers] };
  const named = trackers.find((tracker) => tracker.key === ref.rowKey || tracker.repo === ref.rowKey);
  if (named === undefined) return refusal("unknown-tracker", `\`${ref.rowKey}#${ref.number}\` names no declared tracker (declared: ${declaredList(trackers)}); nothing is defaulted to another tracker's row of that number`);
  return { trackers: [named] };
}

function declaredList(trackers: readonly TrackerRef[]): string {
  return trackers.map((tracker) => `${tracker.key === "" ? "the empty key" : `\`${tracker.key}\``} (${tracker.repo})`).join(", ");
}

function chosenRow({ found, number, sessionLabel }: ChosenRowArguments): FoundRow | RefusedOutcome {
  if (found.length === 1) return found[0];
  const held = found.filter((one) => one.row.labels.includes(sessionLabel));
  if (held.length !== 1) return refusal("ambiguous-row", `#${number} is a row in more than one tracker (${found.map((one) => `${spellRow(one.tracker, number)} ${one.row.state}`).join(" and ")}) and neither is the one your claim label \`${sessionLabel}\` names alone: say which, as \`${found.map((one) => spellRow(one.tracker, number)).join("\` or \`")}\``);
  return held[0];
}

function closedRowRefusal({ tracker, state, number, role }: ClosedRowArguments): RefusedOutcome {
  if (role === "on") return refusal("on-closed", `${spellRow(tracker, number)} is ${state}: a block on a finished row waits on nothing, so no \`blockedBy\` edge is written. Name the row that is still open, or, if the wait is on a person, declare \`blocked <row> <reason>\` without \`--on\``);
  return refusal("row-closed", `${spellRow(tracker, number)} is ${state}: a \`blocked\` declaration on a closed row labels a reader who cannot act. If it is the row you hold it has to be REOPENED first (\`gh issue reopen ${number} --repo ${tracker.repo}\`, by a person); if you meant another row, name it as \`<tracker key>#${number}\``);
}

function spellRow(tracker: TrackerRef, number: number): string {
  return `${tracker.key === "" ? tracker.repo : tracker.key}#${number}`;
}

function refusal(refused: Refusal["refused"], why: string): RefusedOutcome {
  return { refused: { refused, why } };
}

function readCandidates({ candidates, look, number }: CandidatesArguments): CandidatesOutcome {
  const found: FoundRow[] = [];
  for (const tracker of candidates) {
    const refused = addFound(found, { look, tracker, number });
    if (refused !== null) return { refused };
  }
  return { found };
}

function addFound(found: FoundRow[], lookup: RowLookupArguments): Refusal | null {
  const read = rowLookedUp(lookup);
  if ("refused" in read) return read.refused;
  if (read.row !== null) found.push({ tracker: lookup.tracker, row: read.row });
  return null;
}

function rowLookedUp({ look, tracker, number }: RowLookupArguments): RowLookupOutcome {
  try {
    return { row: look(tracker.repo, number) };
  } catch (error: any) {
    return refusal("unreadable-row", `could not read #${number} of ${tracker.repo} (${failureLine(error)}), so nothing was labelled or written`);
  }
}
