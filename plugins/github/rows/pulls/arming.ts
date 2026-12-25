import type { ArmingPullRead, QueueSeat, RowsRun } from "../../../../src/plugins/contracts/code-host-rows.ts";
import { armedNodeOf, armedReason } from "./armed-state.ts";

/** A row's blocked-by edges as `gh issue view --json blockedBy` returns them. */
type BlockedByRow = { blockedBy?: { nodes?: unknown; totalCount?: unknown } } | null;

/**
 * The OPEN blockers of the row `number` of `repo` (see {@link openBlockersOf}): `null` for a list that cannot be trusted whole. THROWS when the read is refused.
 * @param args the read's arguments
 * @param args.repo the repository the row is in
 * @param args.number the row's number
 * @param args.run the `gh` the read goes through
 */
export function openBlockersOfRow({ repo, number, run }: { repo: string; number: number; run: RowsRun }): number[] | null {
  return openBlockersOf(JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "blockedBy"])));
}

/**
 * The numbers of a row's OPEN blockers, or `null` when the list cannot be trusted whole (no `nodes` array, or fewer nodes than the total with none of them open: the page was cut). A node without a
 * state counts as open, because "not known closed" is not "closed".
 * @param row the row as `gh issue view --json blockedBy` answered it
 */
export function openBlockersOf(row: BlockedByRow): number[] | null {
  const nodes = row?.blockedBy?.nodes;
  if (!Array.isArray(nodes)) return null;
  const open = nodes.filter((node) => String(node?.state ?? "OPEN").toUpperCase() === "OPEN").map((node) => Number(node?.number));
  const total = row?.blockedBy?.totalCount;
  if (open.length === 0 && typeof total === "number" && total > nodes.length) return null;
  return open;
}

/**
 * The labels of the row `number` of `repo`. THROWS when the read is refused or the answer carries no label list.
 * @param args the read's arguments
 * @param args.repo the repository the row is in
 * @param args.number the row's number
 * @param args.run the `gh` the read goes through
 */
export function labelsOfRow({ repo, number, run }: { repo: string; number: number; run: RowsRun }): string[] {
  return JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "labels"])).labels.map((label: { name: string }) => label.name);
}

/**
 * The comments already on pull request `number`: only their bodies are read. THROWS when the read is refused or the answer carries no comment list.
 * @param args the read's arguments
 * @param args.repo the repository the pull request is in
 * @param args.number the pull request's number
 * @param args.run the `gh` the read goes through
 */
export function readPullComments({ repo, number, run }: { repo: string; number: string | number; run: RowsRun }): { body: string }[] {
  const comments = JSON.parse(run(["pr", "view", String(number), "--repo", repo, "--json", "comments"])).comments;
  if (!Array.isArray(comments)) throw new TypeError("the API returned no comment list");
  return comments.map((comment) => ({ body: String(comment?.body ?? "") }));
}

/**
 * Posts `body` as a comment on pull request `number`. A refused write THROWS.
 * @param args the comment to post
 * @param args.repo the repository the pull request is in
 * @param args.number the pull request's number
 * @param args.body the comment's text
 * @param args.run the `gh` the post goes through
 */
export function commentOnPull({ repo, number, body, run }: { repo: string; number: string | number; body: string; run: RowsRun }): void {
  run(["pr", "comment", String(number), "--repo", repo, "--body", body]);
}

/**
 * Adds `labels` to pull request `number`. A refused write THROWS.
 * @param args the labels to add
 * @param args.repo the repository the pull request is in
 * @param args.number the pull request's number
 * @param args.labels the labels to add
 * @param args.run the `gh` the write goes through
 */
export function addLabelsToPull({ repo, number, labels, run }: { repo: string; number: string; labels: readonly string[]; run: RowsRun }): void {
  run(["pr", "edit", number, "--repo", repo, ...labels.flatMap((label) => ["--add-label", label])]);
}

/**
 * What `arm-pr` reads of a pull request before it arms it: its labels, body, state and author. THROWS when the read is refused or the answer has no label list.
 * @param args the read's arguments
 * @param args.repo the repository the pull request is in
 * @param args.number the pull request's number
 * @param args.run the `gh` the read goes through
 */
export function readPullForArming({ repo, number, run }: { repo: string; number: string; run: RowsRun }): ArmingPullRead {
  const view = JSON.parse(run(["pr", "view", number, "--repo", repo, "--json", "labels,body,state,author"]));
  return { labels: view.labels.map((label: { name: string }) => label.name), body: view.body, state: typeof view.state === "string" ? view.state : null, author: view.author?.login ?? null };
}

const SETTLED_STATES = new Set(["MERGED", "CLOSED"]);

/**
 * HOW LONG TO KEEP ASKING after a refused arm, and how often. Measured on #1020: the arm was refused on a pull request that was merging that same second, and a read one second later said OPEN. Five reads
 * two seconds apart is long enough for the platform to settle and short enough that a real refusal is not held up.
 */
const SETTLE_ATTEMPTS = 5;
const SETTLE_INTERVAL_MS = 2_000;
const sleepFor = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** What {@link armMergeOf} may be given besides the request: the sleep between reads, how many reads, how far apart, and where a read it could not make is said. */
export type ArmMergeSeams = { sleep?: (ms: number) => unknown; attempts?: number; intervalMs?: number; error?: (line: string) => void };

/**
 * Arms the merge of pull request `number`: auto-merge, merge commit. If the arm is refused, the pull request may have SETTLED between the caller's read and the write (merged or closed meanwhile), or been
 * armed by the other door, so it is asked before the refusal is believed: settled, then armed. Only a refusal that neither explains is thrown. `armed: false` carries why nothing was left to arm.
 * @param args the pull request to arm
 * @param args.number the pull request's number
 * @param args.repo the repository the pull request is in
 * @param args.run the `gh` the arm goes through
 * @param seams the sleep between reads, how many reads and how far apart, and where a read that cannot be made is said
 */
export function armMergeOf({ number, repo, run }: { number: string; repo: string; run: RowsRun }, seams: ArmMergeSeams = {}): { armed: boolean; reason: string } {
  const { sleep = sleepFor, attempts = SETTLE_ATTEMPTS, intervalMs = SETTLE_INTERVAL_MS, error = console.error } = seams;
  try {
    armPullAuto({ repo, number, run });
    return { armed: true, reason: "auto-merge enabled" };
  } catch (error_) {
    return outcomeOfRefusedArm(error_, { number, repo, run }, { sleep, attempts, intervalMs, error });
  }
}

function outcomeOfRefusedArm(refusal: unknown, pull: { number: string; repo: string; run: RowsRun }, seams: Required<ArmMergeSeams>): { armed: boolean; reason: string } {
  const nothingLeftToArm = (reason: string | null) => ({ armed: false, reason: `${reason} -- nothing was left to arm` });
  const settled = settledStateOf(pull, seams);
  if (settled !== null) return nothingLeftToArm(settledReason(settled));
  const armed = armedReasonUnlessUnreadable(pull, seams.error);
  if (armed !== null) return nothingLeftToArm(armed);
  throw refusal;
}

/**
 * Why the pull request is armed already, or `null` for neither armed nor readable: a read that fails is said.
 * @param args the pull request to read
 * @param args.number the pull request's number
 * @param args.repo the repository the pull request is in
 * @param args.run the `gh` the read goes through
 * @param error where a read that fails is said
 */
function armedReasonUnlessUnreadable({ number, repo, run }: { number: string; repo: string; run: RowsRun }, error: (line: string) => void): string | null {
  try {
    return armedReasonOf({ repo, number, run });
  } catch (error_) {
    error(`arm-pr: could not read whether #${number} is already armed: ${(error_ as Error).message}`);
    return null;
  }
}

/**
 * Why pull request `number` needs no arm (it is merged, queued or auto-merging), or `null` when nobody has armed it. THROWS when the read is refused.
 * @param args the pull request to read
 * @param args.repo the repository the pull request is in
 * @param args.number the pull request's number
 * @param args.run the `gh` the read goes through
 */
export function armedReasonOf({ repo, number, run }: { repo: string; number: string; run: RowsRun }): string | null {
  return armedReason(armedNodeOf({ number, repo, run }));
}

/**
 * The state of the pull request once the arm was refused, asked up to `attempts` times with `sleep` between; `null` when it never reads as settled. A read that fails is said and counts as unread.
 * @param pull the pull request to read
 * @param pull.number the pull request's number
 * @param pull.repo the repository the pull request is in
 * @param pull.run the `gh` the read goes through
 * @param seams the sleep, how many reads and how far apart
 */
function settledStateOf(pull: { number: string; repo: string; run: RowsRun }, seams: Required<Pick<ArmMergeSeams, "sleep" | "attempts" | "intervalMs">>): string | null {
  for (let asked = 0; asked < seams.attempts; asked += 1) {
    const state = settledStateAsked(asked, pull, seams);
    if (state !== null) return state;
  }
  return null;
}

function settledStateAsked(asked: number, { number, repo, run }: { number: string; repo: string; run: RowsRun }, { sleep, intervalMs }: Required<Pick<ArmMergeSeams, "sleep" | "intervalMs">>): string | null {
  if (asked > 0) sleep(intervalMs);
  const state = stateOrUnread({ repo, number, run });
  return state !== null && SETTLED_STATES.has(state) ? state : null;
}

/**
 * Pull request `number`'s state in `repo`, read through `run` as `pullStateOf` reads it, or `null` when the read fails: the failure is said, and the read counts as unread.
 * @param args the pull request to read
 * @param args.repo the repository the pull request is in
 * @param args.number the pull request's number
 * @param args.run the `gh` the read goes through
 */
function stateOrUnread({ repo, number, run }: { repo: string; number: string; run: RowsRun }): string | null {
  try {
    return pullStateOf({ repo, number, run });
  } catch (error) {
    console.error(`arm-pr: could not read #${number}'s state: ${(error as Error).message}`);
    return null;
  }
}

/**
 * The state of pull request `number` (`OPEN`, `MERGED` or `CLOSED`), or `null` for an answer that carries none. THROWS when the read is refused.
 * @param args the pull request to read
 * @param args.repo the repository the pull request is in
 * @param args.number the pull request's number
 * @param args.run the `gh` the read goes through
 */
export function pullStateOf({ repo, number, run }: { repo: string; number: string; run: RowsRun }): string | null {
  const state = JSON.parse(run(["pr", "view", number, "--repo", repo, "--json", "state"])).state;
  return typeof state === "string" ? state : null;
}

/** Why a pull request in `state` has nothing left to arm, or `null` when it is still open or its state is unknown. */
export function settledReason(state: string | null): string | null {
  if (state === null) return null;
  return SETTLED_STATES.has(state) ? `it is already ${state.toLowerCase()}` : null;
}

/**
 * The write: enables auto-merge (merge commit) on pull request `number`. A refused `run` THROWS, and its exit is not the evidence that it took: a caller reads the pull request back.
 * @param args the pull request to arm
 * @param args.repo the repository the pull request is in
 * @param args.number the pull request's number
 * @param args.run the `gh` the write goes through
 */
export function armPullAuto({ repo, number, run }: { repo: string; number: string | number; run: RowsRun }): void {
  run(["pr", "merge", "--auto", "--merge", String(number), "--repo", repo]);
}

/**
 * One page of the runs of `workflow` on `main`, newest first. THROWS when the read is refused; a page with no `workflow_runs` list is an empty page.
 * @param args the read's arguments
 * @param args.repo the repository the workflow is in
 * @param args.workflow the workflow's file name
 * @param args.page the page to read
 * @param args.perPage how many runs a page holds
 * @param args.run the `gh` the read goes through
 */
export function trunkRunsPage({ repo, workflow, page, perPage, run }: { repo: string; workflow: string; page: number; perPage: number; run: RowsRun }): any[] {
  const url = `repos/${repo}/actions/workflows/${workflow}/runs?branch=main&per_page=${perPage}&page=${page}`;
  return JSON.parse(run(["api", url])).workflow_runs ?? [];
}

const SEAT_QUERY = "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r)"
  + "{pullRequest(number:$n){id headRefOid mergeStateStatus mergeQueueEntry{position state jump}}}}";

const JUMP_MUTATION = "mutation($id:ID!,$oid:GitObjectID!){enqueuePullRequest(input:{pullRequestId:$id,jump:true,expectedHeadOid:$oid})"
  + "{mergeQueueEntry{position state jump}}}";

/**
 * The pull request's seat in the merge queue: its node id, its head, its merge state and its queue entry (null when it is not queued). THROWS when the read is refused or answers no pull request.
 * @param args the pull request to read
 * @param args.number the pull request's number
 * @param args.repo the repository the pull request is in
 * @param args.run the `gh` the read goes through
 */
export function readQueueSeat({ number, repo, run }: { number: string; repo: string; run: RowsRun }): QueueSeat {
  const [owner, name] = repo.split("/", 2);
  const pr = JSON.parse(run(["api", "graphql", "-f", `query=${SEAT_QUERY}`, "-f", `o=${owner}`, "-f", `r=${name}`, "-F", `n=${number}`, "--jq", ".data.repository.pullRequest"]));
  if (!pr || typeof pr.id !== "string") throw new Error("the read answered no pull request");
  return pr;
}

/**
 * The write: enqueues the pull request with `id` at the FRONT of the merge queue, expecting its head to be `headOid`. The answer is not the evidence: a caller reads the seat back. A refused write THROWS.
 * @param args the jump to make
 * @param args.id the pull request's node id
 * @param args.headOid the head commit the jump expects
 * @param args.run the `gh` the write goes through
 */
export function jumpToFront({ id, headOid, run }: { id: string; headOid: string; run: RowsRun }): void {
  run(["api", "graphql", "-f", `query=${JUMP_MUTATION}`, "-f", `id=${id}`, "-f", `oid=${headOid}`]);
}

/**
 * The command a person runs to take a pull request out of the merge queue by hand, for a message that says the dequeue failed.
 * @param id the pull request's node id
 */
export const dequeueByHandCommand = (id: string): string => `gh api graphql -f query='mutation($id:ID!){dequeuePullRequest(input:{id:$id}){mergeQueueEntry{state}}}' -f id=${id}`;
