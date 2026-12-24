/**
 * Writes what a release or a decline changes on a row: its labels, its status, its record comment, and the worktree it keeps or removes.
 */
import { REPO } from "../project/project-identity.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { READY_LABEL, WAS_READY_LABEL } from "../queue/ready-label-audit.ts";
import { runBatch } from "../work-gate/reads/read-memo-and-exit.ts";
import { CLAIM_RECORD_SCOPE } from "../claims/claim-scope.ts";
import { CLAIM_LABEL, STARTED_LABEL, CLAIM_RECORD_MARKER, STATE_LABELS, stateLabelFindings } from "../claims/claim-labels.ts";
import { BLOCKED_LABEL, BACKLOG_LABEL, SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { assertNoLeakInArgv } from "../lib/leak-patterns.ts";
import { rows } from "../plugins/rows.ts";
import { PluginActivationRefusal } from "../plugins/code-host-slot.ts";
import type { CodeHostRows } from "../plugins/contracts/code-host-rows.ts";
import { CLAIM_RECORD_BRANCH, CLAIM_RECORD_WORKTREE, CLAIM_RECORD_NOTHING, ANSWER_LABEL_PREFIX, BRANCH_LABEL_PREFIX, WORKTREE_LABEL_PREFIX, defaultRun, CODE_HOST_COMMAND, claimGh, type IssueClaim, type Tracker } from "./claim-runners-and-vocabulary.ts";
import { fetchClaimComments, claimedObjects, ghSaid, claimStatus } from "./claim-record-reading.ts";
import { removeOrKeepWorktree, removeClaimedWorktree, recordPredecessorGone } from "./claim-worktree-removal.ts";
import { moveProjectStatus } from "./claim-project-status.ts";
export { removeOrKeepWorktree, removeClaimedWorktree, recordPredecessorGone, predecessorGonePath } from "./claim-worktree-removal.ts";

/**
 * Gives a row back. A row dispatched or claimed and then declined returns to genuinely unclaimed and says so, rather than sitting `in-progress` with nobody obligated to un-label it.
 * It refuses to release a row this session does not hold, and a row with more than one session label, since removing them all could take back the other session's legitimate claim.
 * It restores the label the row carried before the claim, not always `ready`, because a row that was not ready would otherwise become invisible to the Ready queue; `WAS_READY_LABEL` is the only place that fact survives.
 * A `blockedReason` makes the decline a finding: the row is blocked, not merely ready again, and the reason goes in an issue comment, since a label carries no free text.
 * The worktree is removed first: a dirty one refuses the whole decline, so the claim record cannot disappear while uncommitted work survives untracked. Only the releasing session owns the worktree it removes.
 * A closed row has no lane to go back to, so `isClosed` wins over every other reason to add a label, and labels only come off.
 * `keepWorktree` leaves the recorded worktree in place, since a dirty tree from a stalled session would otherwise destroy its unpushed commits or refuse the decline entirely; the caller decides what becomes of the tree.
 * The recorded objects come from the claim comment, with the old label read only as a migration, and are read after the ownership check so a refused decline costs no call.
 * @param issueNumber the row
 * @param mySession the session declining the row
 * @param options the reads and writes it makes, all optional
 * @param options.run the function that runs commands
 * @param options.moveStatus moves the row's Status view
 * @param options.blockedReason why the row is blocked, when the decline is a finding
 * @param options.removeWorktree removes the recorded worktree
 * @param options.keepWorktree whether the recorded worktree stays
 * @param options.predecessorGone whether the caller asserts the predecessor is gone
 * @param options.answer the session that owes an answer, which releases the row to `answer:<session>` instead of `ready`
 * @param options.fetchComments reads the row's comments
 * @param options.recordGone records the predecessor as gone
 * @param options.tracker the tracker the row lives in, the first one when absent
 *
 * A row dispatched and then declined sits marked until someone releases it: a stale marker is visible and costs a question, while a double dispatch is invisible and costs a worker's evening.
 */
export function declineRow(issueNumber: number, mySession: string, options: DeclineOptions = {}): DeclineResult {
  const settings = withDeclineDefaults(options);
  if (settings.blockedReason && settings.answer) return { declined: false, reason: "--blocked and --answer are two different releases (a finding vs. a ruling owed); give one" };
  const repo = settings.tracker?.repo ?? REPO;
  const before = fetchLabels(issueNumber, { repo });
  const status = claimStatus(before.labels);
  const ownershipReason = declineOwnershipReason(status, mySession);
  if (ownershipReason) return { declined: false, reason: ownershipReason };
  return releaseOwnedRow(issueNumber, { ...settings, mySession, before, status }, repo);
}

type DeclineResult =
  | { declined: true; restoredReady: boolean; blocked: boolean; closed: boolean; statusMoved: true; }
  | { declined: true; restoredReady: true; blocked: false; closed: false; statusMoved: false; notOnBoard: boolean; statusReason: string; }
  | { declined: false; reason: string; };

type DeclineOptions = {
  run?: typeof defaultRun; moveStatus?: typeof moveProjectStatus; blockedReason?: string;
  removeWorktree?: typeof removeClaimedWorktree; keepWorktree?: boolean; predecessorGone?: boolean; answer?: string;
  fetchComments?: typeof fetchClaimComments; recordGone?: typeof recordPredecessorGone; tracker?: Tracker;
};

function withDeclineDefaults({ run = defaultRun, moveStatus = moveProjectStatus, blockedReason, removeWorktree = removeClaimedWorktree,
  fetchComments = fetchClaimComments, keepWorktree = false, predecessorGone = false, answer, recordGone = recordPredecessorGone, tracker }: DeclineOptions) {
  return { run, moveStatus, blockedReason, removeWorktree, fetchComments, keepWorktree, predecessorGone, answer, recordGone, tracker };
}

/**
 * Pure: may `mySession` decline this row at all, given its labels?
 * @param status the row's claim status
 * @param status.claimed whether the row is claimed
 * @param status.sessions the sessions holding it
 * @param mySession the session asking to decline
 * @returns a refusal reason, or `null` to proceed
 */
export function declineOwnershipReason(status: { claimed: boolean; sessions: string[]; }, mySession: string): string | null {
  if (!status.claimed) return "row is not claimed -- nothing to decline";
  if (status.sessions.length > 1) {
    return `row carries multiple session labels (${status.sessions.join(", ")}) -- an unresolved race, `
      + "not a single decline; resolve it by hand";
  }
  if (!status.sessions.includes(mySession)) {
    const by = status.sessions.length > 0 ? status.sessions.join(", ") : "someone (no session label recorded yet)";
    return `row is held by ${by}, not ${mySession} -- refusing to release a claim that is not this session's`;
  }
  return null;
}

type OwnedRow = ReturnType<typeof withDeclineDefaults> & Pick<ReleaseInputs, "mySession" | "before" | "status">;

function releaseOwnedRow(issueNumber: number, { fetchComments, ...owned }: OwnedRow, repo: string): DeclineResult {
  const recorded = claimedObjects({ labels: owned.before.labels, comments: fetchComments(issueNumber, { repo }) });
  const landed: string[] = [];
  return withLandedWrites(issueNumber, landed, () => releaseRow(issueNumber, { ...owned, recorded, landed }));
}

/**
 * The part of `declineRow` from the worktree removal on; every write is recorded in `given.landed` as it succeeds, so a later failure can say what landed.
 * The release goes on the record, so the newest claim-record comment stops naming a worktree this call has just removed.
 * A label carries no free text, so the blocked reason goes in a comment a future reader can see.
 * @param issueNumber the row being released
 * @param release the release's inputs and the reads it made
 * @param release.run the function that runs commands
 * @param release.moveStatus moves the row's Status view
 * @param release.blockedReason why the row is marked blocked, when it is
 * @param release.removeWorktree removes the claimed worktree
 * @param release.keepWorktree whether the recorded worktree stays
 * @param release.predecessorGone whether the caller asserts the predecessor is gone
 * @param release.answer the session that owes an answer, when there is one
 * @param release.mySession the session releasing the row
 * @param release.before the row's state before the release
 * @param release.status the row's claim status
 * @param release.recorded the branch and worktree the claim recorded
 * @param release.recorded.branch the branch the claim recorded, when one was
 * @param release.recorded.worktree the worktree the claim recorded, when one was
 * @param release.recorded.nothing set when the claim named no git object
 * @param release.landed the writes made so far, appended as they succeed
 * @param release.recordGone records the predecessor as gone
 * @param release.tracker the tracker the row lives in, the first one when absent
 */
export function releaseRow(issueNumber: number, release: ReleaseInputs): DeclineResult {
  const { moveStatus, blockedReason, before, tracker } = release;
  const repo = tracker?.repo ?? REPO;
  const refusal = removeOrKeepWorktree(release);
  if (refusal !== null) return refusal;
  const isClosed = before.state === "CLOSED";
  const restoreReady = relabelForDecline(issueNumber, release, { isClosed, repo });
  recordReleaseOnRow(issueNumber, release, { isClosed, repo });
  return declineVerdict({ issueNumber, isClosed, restoreReady, blockedReason, moveStatus, tracker });
}

/** What a release is made from: the decline's settings, the reads it made and the writes so far. */
type ReleaseInputs = {
  run: typeof defaultRun; moveStatus: typeof moveProjectStatus; blockedReason?: string;
  removeWorktree: typeof removeClaimedWorktree; keepWorktree: boolean; predecessorGone: boolean; answer?: string; mySession: string;
  before: IssueClaim; status: ReturnType<typeof claimStatus>; recorded: { branch: string | null; worktree: string | null; nothing?: true; };
  landed: string[]; recordGone: typeof recordPredecessorGone; tracker?: Tracker;
};

type OnRow = { isClosed: boolean; repo: string; };

function relabelForDecline(issueNumber: number, { before, blockedReason, answer, status, mySession, landed }: ReleaseInputs, { isClosed, repo }: OnRow): boolean {
  const wasReady = before.labels.includes(WAS_READY_LABEL);
  const keepsState = before.labels.some((label) => label !== CLAIM_LABEL && STATE_LABELS.includes(label));
  const { restoreReady, addLabels } = declineAddLabels({ isClosed, wasReady, blockedReason, answer, keepsState });
  const removeLabels = declineRemoveLabels(status, mySession, { wasReady });
  writeDeclineLabels(issueNumber, { removeLabels, addLabels }, { landed, closed: isClosed, repo });
  return restoreReady;
}

/**
 * Pure: what a decline's label edit should add, and whether that amounts to a `ready` restore. `isClosed` wins over every other reason to add a label: a closed row has no lane to go back to.
 * `answer:` is not a state and clears by being removed, so a row answered with nothing else would be left in no state; `backlog` is the one state nobody has to remember to remove, and `ready` beside `answer:` would be offered.
 * The claim took `backlog` off a row, so a release with no other state puts it back, since a released row left with no state label trips `row-without-exactly-one-state`.
 * @param facts the row's state at the decline
 * @param facts.isClosed whether the row is closed
 * @param facts.wasReady whether the row was Ready before the claim
 * @param facts.blockedReason why the row is marked blocked, when it is
 * @param facts.answer the session that owes an answer, when there is one
 * @param facts.keepsState whether the claim kept a state label the decline does not remove
 */
export function declineAddLabels({ isClosed, wasReady, blockedReason, answer, keepsState = false }: { isClosed: boolean; wasReady: boolean; blockedReason: string | undefined; answer?: string; keepsState?: boolean; }): { restoreReady: boolean; addLabels: string[]; } {
  if (isClosed) return { restoreReady: false, addLabels: [] };
  if (answer) return { restoreReady: false, addLabels: [`${ANSWER_LABEL_PREFIX}${answer}`, ...(keepsState ? [] : [BACKLOG_LABEL])] };
  const restoreReady = wasReady && !blockedReason;
  if (blockedReason) return { restoreReady, addLabels: [BLOCKED_LABEL] };
  if (restoreReady) return { restoreReady, addLabels: [READY_LABEL] };
  return { restoreReady, addLabels: keepsState ? [] : [BACKLOG_LABEL] };
}

/**
 * Every label a decline removes. The branch and worktree labels come off too: a stale one would tell a future escalation that a free row is held.
 * @param status the branch and worktree the claim recorded
 * @param status.branch the branch the claim recorded, when one was
 * @param status.worktree the worktree the claim recorded, when one was
 * @param mySession the session releasing the row
 * @param given the decline's inputs
 * @param given.wasReady whether the row was Ready before the claim
 */
export function declineRemoveLabels(status: { branch: string | null; worktree: string | null; }, mySession: string, { wasReady }: { wasReady: boolean; }): string[] {
  return [CLAIM_LABEL, `${SESSION_PREFIX}${mySession}`, STARTED_LABEL,
    ...(status.branch ? [`${BRANCH_LABEL_PREFIX}${status.branch}`] : []),
    ...(status.worktree ? [`${WORKTREE_LABEL_PREFIX}${status.worktree}`] : []),
    ...(wasReady ? [WAS_READY_LABEL] : [])];
}

/**
 * Writes the decline's label edit, then reads the row back and refuses to report a decline that did not durably change it. Labels are created first, because `gh` refuses to add a label it has never created, and a `gh` exit code proves the command ran, never that its effect landed.
 * An open row must hold exactly one state label afterwards: `answer:` is not a state, so a row left with none would be absent from the Ready lane and every label-keyed count.
 * @param issueNumber the row's number
 * @param edit the labels the decline edit changes
 * @param edit.removeLabels the labels the decline edit takes off
 * @param edit.addLabels the labels the decline edit adds
 * @param given the write's inputs
 * @param given.landed the list the verified write is appended to
 * @param given.closed whether the row is closed; a closed row has no lane to be in
 * @param given.repo the tracker's repository, the first's when absent
 */
export function writeDeclineLabels(issueNumber: number, { removeLabels, addLabels }: { removeLabels: string[]; addLabels: string[]; }, { landed, closed, repo = REPO }: { landed: string[]; closed: boolean; repo?: string; }) {
  ensureLabelsExist(addLabels, { repo });
  rows().editRowLabels({ repo, number: issueNumber, remove: removeLabels, add: addLabels, run: claimGh });
  const after = fetchLabels(issueNumber, { repo }).labels;
  refuseUnlandedEdit(issueNumber, { removeLabels, addLabels, after });
  if (!closed) refuseWrongStateCount(issueNumber, after);
  landed.push(`removed labels ${removeLabels.join(", ")}${addLabels.length > 0 ? `; added ${addLabels.join(", ")}` : ""} (verified by re-read)`);
}

function refuseUnlandedEdit(issueNumber: number, { removeLabels, addLabels, after }: { removeLabels: string[]; addLabels: string[]; after: string[]; }) {
  const stillThere = removeLabels.filter((label) => after.includes(label));
  const stillMissing = addLabels.filter((label) => !after.includes(label));
  if (stillThere.length === 0 && stillMissing.length === 0) return;
  throw new Error(`row-claim: #${issueNumber}'s decline edit did NOT durably land -- re-reading the row, `
    + `it still carries ${stillThere.length > 0 ? stillThere.join(", ") : "(none)"} and is still missing `
    + `${stillMissing.length > 0 ? stillMissing.join(", ") : "(none)"}. Refusing to report DECLINED over a `
    + "write whose effect this call cannot confirm (#2746).");
}

function refuseWrongStateCount(issueNumber: number, after: string[]) {
  const stateless = stateLabelFindings([{ number: issueNumber, labels: after }]);
  if (stateless.length === 0) return;
  throw new Error(`row-claim: #${issueNumber}'s decline edit left an OPEN row with ${stateless[0].labels.length === 0 ? "NO state label" : `TWO state labels (${stateless[0].labels.join(", ")})`}`
    + ` (it carries: ${after.join(", ") || "(none)"}). A row is in exactly one of ${STATE_LABELS.join(", ")}; one in none is absent from the Ready lane, the claim pool `
    + "and every label-keyed count. Refusing to report DECLINED over it (#3942).");
}

function recordReleaseOnRow(issueNumber: number, { mySession, recorded, blockedReason, landed }: ReleaseInputs, { isClosed, repo }: OnRow) {
  postReleaseRecord(issueNumber, { session: mySession, recorded }, repo);
  if (recorded.branch || recorded.worktree || recorded.nothing) landed.push("posted the release record");
  if (blockedReason && !isClosed) {
    rows().postRowComment({ repo, row: issueNumber, body: `Declined by \`${mySession}\` and marked \`blocked\`: ${blockedReason}`, run: claimGh });
    landed.push("posted the blocked reason");
  }
}

/**
 * Posts the release record, superseding whatever the last claim recorded. Nothing is posted when nothing was recorded: a row that named no branch or worktree has no record to supersede, and a marker comment on it would be noise.
 * A nothing-claim is a record too, and it is superseded like any other: left newest, a later claim that wrote nothing would inherit its time.
 * @param issueNumber the row being released
 * @param given the release's inputs
 * @param given.session the session releasing the row
 * @param given.recorded the branch, worktree or nothing the claim recorded
 * @param given.recorded.branch the branch the claim recorded, when one was
 * @param given.recorded.worktree the worktree the claim recorded, when one was
 * @param given.recorded.nothing set when the claim named no git object
 * @param repo the tracker's repository, the first's when absent
 */
export function postReleaseRecord(issueNumber: number, { session, recorded }: { session: string; recorded: { branch: string | null; worktree: string | null; nothing?: true; }; }, repo: string = REPO) {
  if (!recorded.branch && !recorded.worktree && !recorded.nothing) return;
  rows().postRowComment({ repo, row: issueNumber, body: claimRecordComment({ session, released: true }), run: claimGh });
}

/**
 * Chooses the reply of a decline. A closed row is off the board's lanes, so nothing moves; a blocked row has no Status to move to, so only labels change.
 * `statusMoved` reads as "nothing needed moving", not "something moved". Unclaimed and Ready are the same state, so a decline moves the Status view back the way a claim moved it forward.
 * @param given the decline's inputs
 * @param given.issueNumber the row being declined
 * @param given.isClosed whether the row is closed
 * @param given.restoreReady whether the row goes back to Ready
 * @param given.blockedReason why the row is marked blocked, when it is
 * @param given.moveStatus moves the row's Status view
 * @param given.tracker the tracker the row lives in
 */
export function declineVerdict({ issueNumber, isClosed, restoreReady, blockedReason, moveStatus, tracker }: {
  issueNumber: number; isClosed: boolean; restoreReady: boolean; blockedReason: string | undefined; moveStatus: typeof moveProjectStatus; tracker?: Tracker;
}): DeclineResult {
  if (isClosed) return { declined: true, restoredReady: false, blocked: false, closed: true, statusMoved: true };
  if (!restoreReady) return { declined: true, restoredReady: false, blocked: Boolean(blockedReason), closed: false, statusMoved: true };
  const statusResult = moveStatus(issueNumber, "Ready", tracker ? { tracker } : {});
  if (statusResult.moved) return { declined: true, restoredReady: true, blocked: false, closed: false, statusMoved: true };
  return { declined: true, restoredReady: true, blocked: false, closed: false, statusMoved: false,
    notOnBoard: statusResult.notOnBoard, statusReason: statusResult.reason };
}

/**
 * Runs `act`, which pushes a description onto `landed` after each write it knows succeeded. A failure after at least one is re-thrown carrying that list, so the CLI reports what the row now holds rather than "could not determine"; a failure before any write propagates unchanged, since nothing was written.
 * @template T
 * @param issueNumber the row
 * @param landed the writes so far
 * @param act the writes to run
 */
export function withLandedWrites<T>(issueNumber: number, landed: string[], act: () => T): T {
  try {
    return act();
  } catch (cause) {
    if (landed.length === 0) throw cause;
    throw Object.assign(new Error(`row-claim: #${issueNumber} WAS WRITTEN before a later step failed -- `
      + `landed: ${landed.join("; ")}. The step that failed: ${(cause as Error).message}`, { cause }),
    { landed: [...landed] });
  }
}

/**
 * Reads an issue's current labels from the real board, through the code host, so it is testable without a network call or a real repo.
 * It refuses to guess: a failed read, or an answer of a shape it does not recognise, throws, because an empty label list would read every failure as unclaimed. It reads REST rather than GraphQL, since an exhausted GraphQL pool refused every claim it read and REST is another pool.
 * A code host that serves no rows is refused by name, rather than reported as a failed read. The `state` field is optional: an absent or unrecognised value is read as not verified closed, so every mock without it behaves as before.
 * @param issueNumber the row's number
 * @param deps the tracker and the project declaration to read it with
 * @param deps.repo the tracker the row lives in, the first one by default
 * @param deps.declaration the project's declaration
 * @param deps.declaration.tracker the trackers the project declares
 *
 * The `in-progress` label is the record: applied to the issue itself and timestamped by GitHub's timeline. The Project Status field is only a view, so it is not read here.
 */
export function fetchLabels(issueNumber: number, { repo = REPO, declaration }: { repo?: string; declaration?: { tracker: readonly Tracker[]; }; } = {}): IssueClaim {
  const read = readRow(issueNumber, { repo, declaration });
  if ("unreadable" in read) throw new Error(read.unreadable);
  return read.row;
}

function readRow(issueNumber: number, { repo, declaration }: { repo: string; declaration?: { tracker: readonly Tracker[]; }; }): ReturnType<CodeHostRows["readRestRow"]> {
  try {
    return rows().readRestRow({ repo, number: issueNumber, run: claimGh });
  } catch (cause) {
    if (cause instanceof PluginActivationRefusal) throw cause;
    throw new Error(`row-claim: could not read issue #${issueNumber} from ${repo} -- refusing to guess `
      + `whether it is claimed${ghSaid(cause)}. ${(cause as Error).message}${missingRowHint(issueNumber, { repo, cause }, declaration)}`, { cause });
  }
}

/**
 * A 404 on the row read usually means the row is in another tracker, which is what a row of another tracker reads as when its number is given to the first. GitHub also answers 404 for a repository this token cannot see, so the refusal stays `claim-refused` and names both readings.
 * The hint is named on a second line, so the ledger's first line is unchanged; an unreadable declaration names no tracker rather than guessing one.
 * @param issueNumber the row's number, the one the read answered 404 for
 * @param asked the read that failed
 * @param asked.repo the tracker the row was asked for
 * @param asked.cause the error a failed `gh` call threw
 * @param declaration the trackers the project declares, read from the checkout when absent
 * @param declaration.tracker the trackers the project declares
 * @returns "\n…", or "" when the read was not a 404 or no other tracker is declared
 */
export function missingRowHint(issueNumber: number, { repo, cause }: { repo: string; cause: unknown; }, declaration?: { tracker: readonly Tracker[]; }): string {
  const stderr = String((cause as { stderr?: unknown })?.stderr ?? "");
  if (!/\bHTTP 404\b/.test(`${stderr}\n${(cause as Error)?.message ?? ""}`)) return "";
  const known = declaration ?? readableHomeDeclaration();
  if (known === undefined) return "";
  const others = known.tracker.filter((tracker) => tracker.repo !== repo).map((tracker) => trackerSpelling(tracker));
  const elsewhere = others.length === 0 ? "no other tracker is declared" : `the other declared trackers are ${others.join(", ")}`;
  return `\n#${issueNumber} does not exist in ${repo}, or this token cannot see it; ${elsewhere}. If the row is in one of them, claim it with that tracker's \`--tracker=\` key.`;
}

/**
 * A declared tracker as a caller spells it: its repository, and the `--tracker=` key that names it.
 * @param tracker the declared tracker
 */
export function trackerSpelling(tracker: Tracker): string {
  return tracker.key === "" ? `\`${tracker.repo}\` (the empty key, \`--tracker=\`)` : `\`${tracker.repo}\` (\`--tracker=${tracker.key}\`)`;
}

/** The declaration of this checkout, or `undefined` when it cannot be read: the refusal then names nothing, which is the honest answer. */
export function readableHomeDeclaration(): { tracker: readonly Tracker[]; } | undefined {
  try {
    return homeProjectDeclaration();
  } catch {
    return undefined;
  }
}

/**
 * Creates each label before it is added, because `gh issue edit --add-label` refuses a label that does not exist, and the failure is not atomic: the same command's `--remove-label` still applies. `--force` makes creation idempotent, so a label a previous claim made does not fail.
 * Exported, not module-private, because `row-file.ts` needs the identical creation for the `lane:<owner>` labels it derives.
 * `repo` is the repository the labels are created in: the tracker's, for a claim in a tracker that is not the first, since that repository holds none of them until a claim makes them.
 * @param labels the label names to create
 * @param deps the creation's options, all optional
 * @param deps.batch asks the creates together; absent, one by one
 * @param deps.repo the repository the labels are created in
 */
export function ensureLabelsExist(labels: string[], { batch, repo = REPO }: { batch?: typeof runBatch; repo?: string; } = {}) {
  if (batch !== undefined && labels.length > 1 && createdTogether(labels.map((label) => rows().ensureLabelArgs(label, repo)), batch)) return;
  for (const label of labels) rows().ensureLabelIn({ repo, name: label, run: claimGh });
}

/**
 * The claim's label creates run together. Each create is idempotent and reads nothing of another's, so they can run as one batch.
 * A refused create, or a batch that could not run, is asked again one at a time: `--force` makes the repeat harmless, and the repeat is what throws before any label of the row is written. `false` here means nothing is known to have landed.
 * The batch is a spawn of its own, so the leak guard is asked here as well.
 * @param argvs the argument list of each create
 * @param batch the batch runner
 * @returns whether every create was answered
 */
export function createdTogether(argvs: string[][], batch: typeof runBatch): boolean {
  try {
    return answeredOrNoted(argvs, batch);
  } catch (error) {
    process.stderr.write(`NOTE: the label creates could not be batched, so they run one by one: ${error instanceof Error ? error.message : String(error)}\n`);
    return false;
  }
}

function answeredOrNoted(argvs: string[][], batch: typeof runBatch): boolean {
  if (everyCreateAnswered(argvs, batch)) return true;
  process.stderr.write("NOTE: a label create was refused in the batch, so the creates run one by one\n");
  return false;
}

function everyCreateAnswered(argvs: string[][], batch: typeof runBatch): boolean {
  for (const args of argvs) assertNoLeakInArgv(CODE_HOST_COMMAND, args);
  const answers = batch(argvs.map((args) => ({ args, repo: undefined })));
  return answers.every((answer) => !("failed" in answer));
}

/**
 * The claim-record comment for a claim, or, with both fields absent, for a release.
 * The marker is an HTML comment, so it is invisible in the rendered thread while still being the thing `claimRecordFrom` matches; a prose heading would be matched by anyone quoting the comment.
 * A release writes the marker with no field lines, so "released" and "never recorded" stay distinguishable; without it `check` would keep naming a worktree this tool had removed.
 * `nothing` is the reason a claim names no git object: it is what makes that claim legible to the stall check, which cannot evaluate a claim that wrote none.
 * `scope` is the row's scope hash as the claim read it; a record without the line reads `scope: null`, as every record written before it does.
 * @param given the record's fields
 * @param given.session the session that claimed or released the row
 * @param given.branch the branch the claim records, when one is recorded
 * @param given.worktree the worktree the claim records, when one is recorded
 * @param given.nothing the reason the claim names no git object
 * @param given.scope the scope hash the claim read
 * @param given.released whether the record is a release
 */
export function claimRecordComment({ session, branch, worktree, nothing, scope, released = false }: { session: string; branch?: string | null; worktree?: string | null; nothing?: string | null; scope?: string | null; released?: boolean; }): string {
  const what = released ? `released by \`${session}\`` : `claimed by \`${session}\``;
  const objects = released ? [] : recordedObjectLines({ branch, worktree, nothing });
  const lines = [...objects, ...(!released && scope ? [`${CLAIM_RECORD_SCOPE} ${scope}`] : [])];
  return [CLAIM_RECORD_MARKER, `**Claim record** -- ${what}.`, "", ...lines,
    ...(objects.length === 0 ? ["No branch or worktree is recorded for this row."] : []),
    "", "The branch and worktree live here rather than in a `branch:`/`worktree:` label because GitHub "
    + "caps a label name at 50 characters and an ordinary absolute path does not fit (#987).",
  ].join("\n");
}

function recordedObjectLines({ branch, worktree, nothing }: { branch?: string | null; worktree?: string | null; nothing?: string | null; }): string[] {
  return [
    ...(branch ? [`${CLAIM_RECORD_BRANCH} ${branch}`] : []),
    ...(worktree ? [`${CLAIM_RECORD_WORKTREE} ${worktree}`] : []),
    ...(nothing ? [`${CLAIM_RECORD_NOTHING} ${nothing}`] : []),
  ];
}
