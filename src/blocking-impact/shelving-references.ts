/**
 * What a B4 shelving's reason names, a row or a pull request, and who holds it: the resolver a tick is given, the reading of a reason's reference, and the row keys a tick names rows by. Pure, with no I/O.
 */
import type { PullRequestState } from "./gate-messages.ts";

/** What a held row or pull request resolves to: the session holding it, and the row it stands for (a pull request's `Closes`), or `null` when none is known. `repo` is the keyed tracker that row is in (absent for the home tracker's). */
export type Held = { holder: string; row: number | null; repo?: string };
/** `repo` is `#N in <repo>`, a pull request of that repository. `tracker` is the repository whose tracker a BARE row number belongs to (absent for the home tracker), which `refOfShelving` sets. */
export type Ref = { number: number; repo?: string; tracker?: string };
/**
 * What a deadlock needs and a holder does not: the open pull request a ref names (its display name and the rows it declares it closes), and the open rows a row waits on (`b4-cycle.ts`; the home
 * tracker's unless `tracker` names another's). `closingPrOf` is the holder's open pull request that closes `row`, with its review decision: `null` when the holder has none the gate can read (agent-org#1426).
 */
export type Waits = { prOf: (ref: Ref) => { pr: string; closes: number[] } | null; blockersOf: (row: number, tracker?: string) => number[]; closingPrOf: (row: number, holder: string, tracker?: string) => PullRequestState | null };
/** `waits` is absent on a resolver written without the edges (a test's table), which finds no deadlock. */
export type Resolver = ((ref: Ref) => Held | null) & { waits?: Waits };
/** `repo` is the repository whose tracker the row is in: absent for the home tracker's rows, and set for a keyed tracker's, whose reasons number ITS rows. */
export type Shelved = { number: number; reason: string; repo?: string };

/**
 * WHO HOLDS THE THING A REASON NAMES. A bare `#N` is a claimed ROW first (its own `session:` label, and it stands for itself), then an open pull request of the home repository (its label, and the row
 * its body `Closes`); `#N in <repo>` is a pull request of that repository only. `null` is a thing nobody is known to hold, which `holdingsOf` counts as unattributed.
 * A ref with a `tracker` is a keyed tracker's bare row number: the row is looked for in THAT tracker's open rows (`trackers`, keyed by repository) and never the home tracker's, then in that repository's pull requests.
 * The resolver also carries `waits` (the pull request's whole `Closes` and the rows' `blockedBy` edges, held or not), which is what `deadlocksOf` reads.
 * @param given the rows, pull requests and readers the resolver works from
 * @param given.rows the home tracker's open rows, with their `blockedBy` edges
 * @param given.prs the open pull requests, with their repository and review decision
 * @param given.trackers the open rows of each keyed tracker, by repository
 * @param given.sessionOf the session that holds an item, or `null`
 * @param given.closesOf the rows a pull request's `Closes` names
 */
export function resolverOf(given: ResolverGiven): Resolver {
  const resolve = (ref: Ref): Held | null => resolveRef(ref, given);
  return Object.assign(resolve, { waits: waitsOf(given) });
}

function waitsOf(given: ResolverGiven): Waits {
  return {
    prOf: (ref: Ref) => prOfRef(given, ref),
    closingPrOf: (row: number, holder: string, tracker?: string) => closingPrOfRow(given, { row, holder, tracker }),
    blockersOf: (row: number, tracker?: string) => openBlockersOf(rowsOfTracker(given, tracker).find((r) => Number(r.number) === row)),
  };
}

function resolveRef(ref: Ref, given: ResolverGiven): Held | null {
  const { number, repo, tracker } = ref;
  const row = repo === undefined ? rowsOfTracker(given, tracker).find((r) => Number(r.number) === number) : undefined;
  const rowHolder = row === undefined ? null : given.sessionOf(row);
  const keyed = tracker === undefined ? {} : { repo: tracker };
  if (rowHolder !== null) return { holder: rowHolder, row: number, ...keyed };
  const pr = prNamed(given, ref);
  const prHolder = pr === undefined ? null : given.sessionOf(pr);
  return pr === undefined || prHolder === null ? null : { holder: prHolder, row: given.closesOf(pr)[0] ?? null, ...keyed };
}

function prOfRef(given: ResolverGiven, ref: Ref) {
  const pr = prNamed(given, ref);
  const repo = ref.repo ?? ref.tracker;
  return pr === undefined ? null : { pr: repo === undefined ? `#${ref.number}` : `${repo.split("/").pop()}#${ref.number}`, closes: given.closesOf(pr) };
}

function closingPrOfRow(given: ResolverGiven, { row, holder, tracker }: { row: number; holder: string; tracker?: string }): PullRequestState | null {
  const pr = given.prs.find((p) => p.repo === tracker && given.closesOf(p).includes(row) && given.sessionOf(p) === holder);
  if (pr === undefined) return null;
  return { pr: pr.repo === undefined ? `#${pr.number}` : `${pr.repo.split("/").pop()}#${pr.number}`, review: pr.reviewDecision ?? null };
}

function prNamed({ prs }: ResolverGiven, { number, repo, tracker }: Ref) {
  return prs.find((p) => Number(p.number) === number && p.repo === (repo ?? tracker));
}

function rowsOfTracker({ rows, trackers = {} }: ResolverGiven, tracker?: string) {
  return tracker === undefined ? rows : Object.hasOwn(trackers, tracker) ? trackers[tracker] : [];
}

export type ResolverGiven = { rows: { number: number; blockedBy?: unknown }[]; prs: { number: number; repo?: string; reviewDecision?: string | null }[]; trackers?: Record<string, { number: number; blockedBy?: unknown }[]>; sessionOf: (item: any) => string | null; closesOf: (pr: any) => number[] };

/**
 * The OPEN rows a row's `blockedBy` edge names. `nodes` keeps closed blockers, which are waits that have cleared; a node with no `state` is read as open (`arm-pr.ts`'s `openBlockersOf`, which drags in the arming path and is not imported here).
 * @param row the row, with its `blockedBy` nodes
 */
function openBlockersOf(row: any): number[] {
  const nodes: any[] = Array.isArray(row?.blockedBy?.nodes) ? row.blockedBy.nodes : [];
  return nodes.filter((node) => String(node?.state ?? "OPEN").toUpperCase() === "OPEN").map((node) => Number(node?.number));
}

/** The Region text of a B4 reason: its bare `#N` is a row of the tracker the shelved row is in. The pull-request text's is not (`refOfShelving`). */
const REGION_REASON = /^overlaps the Region of #/;

/**
 * A row's identity across trackers, which `holdingsOf`'s `named` is a set of: the bare number for the home tracker's, `<repo>#<number>` for a keyed tracker's.
 * @param number the row's number
 * @param repo the keyed tracker's repository, absent for the home tracker's
 */
export const rowKey = (number: number, repo?: string): number | string => (repo === undefined ? number : `${repo}#${number}`);

/** The overlap B4 named in a pull-request reason: `overlaps #878 in a11ign/agent-org, which already touches: .github/workflows/ci.yml, package.json. B4: ...` gives `.github/workflows/ci.yml, package.json`. */
export const TOUCHED_FILES = /which already touches: (.+?)\. B4:/;

/**
 * THE REF A SHELVING NAMES. A keyed tracker's shelving (`repo` set) names ITS rows by bare number in the Region text (`overlaps the Region of #469`), so that ref carries the repository and resolves
 * against that tracker's rows. The pull-request text (`overlaps #12, which already touches`) is left bare: a keyed repository's own pull requests are named `#12 in <repo>`
 * (`file-overlap-rule.ts`'s `prName`), so a bare number there is the home repository's pull request, as it always was.
 * @param shelving the shelving, with its reason and keyed tracker
 * @param shelving.reason the B4 reason text
 * @param shelving.repo the keyed tracker the shelved row is in, absent for the home tracker's
 */
export function refOfShelving({ reason, repo }: Shelved): Ref | null {
  const ref = heldRefOf(reason);
  const keepsRef = ref === null || repo === undefined || ref.repo !== undefined || !REGION_REASON.test(reason);
  return keepsRef ? ref : { ...ref, tracker: repo };
}

/**
 * The row or pull request a B4 reason names, or `null` for any other shelving (a template gap, a branch on `origin`, a declared wait). The two B4 texts are
 * `overlaps the Region of #N, a row already claimed ...` and `overlaps #N[ in repo], which already touches ...` (`file-overlap-rule.ts`).
 * @param reason the B4 reason of a shelving
 */
export function heldRefOf(reason: string): Ref | null {
  const found = /^overlaps (?:the Region of )?#(\d+)(?: in (\S+?),)?/.exec(reason);
  return found ? { number: Number(found[1]), ...(found[2] === undefined ? {} : { repo: found[2] }) } : null;
}
