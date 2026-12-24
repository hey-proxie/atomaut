/**
 * The stop hook's bound: the `blocked` declaration it makes for a worker whose turn ends with no pull request and no declaration after the refusals are used up,
 * and the reading of the block an earlier bound left once its answer has come.
 */
import type { Declaration, Gh, RowComment, RowLook } from "../agents/worker-state.ts";
import { WORKER_STATE_DIR, applyBlocked, ghRowLook, resolveBlockedRow, rulingOn, writeDeclaration } from "../agents/worker-state.ts";
import { githubTicketAdapter } from "../ticket-port/github-adapter.ts";

/** Refusals in a row for one claimed row before the stop is allowed. The chairman's number (a11ign#4957): two. */
export const MAX_REFUSALS = 2;

/**
 * The reason the bound declares: today's text, or, after a block that was answered, that block's first line named.
 * @param answered the block that was answered, or null when none was
 */
const boundReason = (answered: { reason: string } | null): string =>
  answered === null
    ? `ended its turn after ${MAX_REFUSALS} refusals of worker:stop-hook with no pull request and no declaration; nothing says what it was waiting for`
    : `second bound after an answered block (${answered.reason}); the turn ended again with no pull request and no declaration`;

/** The seams the bound reads and writes through: the `gh` runner, the trackers, the clock, the state directory and the two label prefixes. */
type BoundSeams = { gh: Gh; trackers: readonly { key: string; repo: string }[]; now: number; stateDir: string; answerPrefix: string; sessionPrefix: string };

/**
 * The `blocked` declaration the bound makes for the worker, through the path `worker:state blocked` takes: the row is read (refused when it is closed or cannot be
 * read), the answer label and the reason are written by `applyBlocked`, and the declaration is written last. Returns the reason it could not be made, or null.
 * Never throws: a failure is a said allowance, as every other read of the hook. The ledger line routes nothing, so the bound makes the blocked declaration itself. It is written last, after the row is read and labelled, so a declaration the row does not carry is never on disk. The row's labels come from the same read as its comments, since whether an earlier block was answered is a label question. A ruling on the earlier block is checked against the reason that block gave, since `applyBlocked` checks the new reason, which no manager has seen; a ruled repeat writes only the declaration.
 * @param declaration the declaration the bound makes: the worker's session and the row's tracker key and number
 * @param seams the host's answers
 */
export function declareAtBound(declaration: Declaration, seams: BoundSeams): string | null {
  try {
    return declareBlocked(declaration, seams);
  } catch (err: any) {
    return String(err?.stderr ?? err?.message ?? err).split("\n")[0];
  }
}

function declareBlocked(declaration: Declaration, seams: BoundSeams): string | null {
  const reads = recordingRowLook(seams.gh);
  const resolved = resolveBlockedRow(declaration, { trackers: seams.trackers, look: reads.look, sessionLabel: `${seams.sessionPrefix}${declaration.session}` });
  if ("refused" in resolved) return resolved.refused.why;
  const answered = answeredBlockOf({ comments: resolved.comments, session: declaration.session, labels: reads.labels(), answerPrefix: seams.answerPrefix });
  return writeBoundBlock({ resolved, answered, seams });
}

/** The row reads of one declaration: `look` reads a row through `gh`, and `labels` are the labels of the row it read last. */
function recordingRowLook(gh: Gh): { look: RowLook; labels: () => string[] } {
  let labels: string[] = [];
  const look: RowLook = (repo, number) => {
    const fact = ghRowLook(gh)(repo, number);
    labels = fact?.labels ?? [];
    return fact;
  };
  return { look, labels: () => labels };
}

type BoundBlock = { resolved: { declaration: Declaration; comments: RowComment[] }; answered: { reason: string; to: string } | null; seams: BoundSeams };

function writeBoundBlock({ resolved, answered, seams }: BoundBlock): string | null {
  const written: Declaration = { ...resolved.declaration, reason: boundReason(answered) };
  if (answered !== null && rulingOn(resolved.comments, { ...written, reason: answered.reason }) !== null) {
    writeDeclaration(`${seams.stateDir}/${WORKER_STATE_DIR}`, written);
    return null;
  }
  const tracker = resolved.declaration.repo as string;
  const writer = githubTicketAdapter({ run: seams.gh, scope: tracker });
  const applied = applyBlocked(written, { gh: seams.gh, tracker, answerPrefix: seams.answerPrefix, writer, comments: resolved.comments });
  writeDeclaration(`${seams.stateDir}/${WORKER_STATE_DIR}`, applied.declaration);
  return null;
}

/**
 * THE BLOCK THIS SESSION ALREADY DECLARED AND THE ANSWER HAS SINCE CLEARED (class stop-hook-bound, agent-org#1687): the newest `BLOCKED` comment the worker left
 * on the row that owes an answer (`Owed by \`<to>\``), when `answer:<to>` is no longer on the row. Its reason is the FIRST line of that comment, so a long reason is
 * quoted by its first line only. `null` when there is no such comment, when the label is still there (no answer has come), or when the comment's time cannot be
 * read (the bound then says what it always said: it cannot tell which block is newest).
 * @param args the row's comments, the worker's session, the row's labels and the prefix of the answer labels
 * @param args.comments the row's comments
 * @param args.session the worker's session
 * @param args.labels the row's labels
 * @param args.answerPrefix the prefix of the answer labels
 */
export function answeredBlockOf({ comments, session, labels, answerPrefix }: { comments: RowComment[]; session: string; labels: string[]; answerPrefix: string }): { reason: string; to: string } | null {
  const header = `BLOCKED (\`${session}\`, declared with \`worker:state\`): `;
  let newest: OwedBlock | null = null;
  for (const comment of comments) {
    const block = blockOfComment(comment, header);
    if (block !== null) newest = newerBlock(newest, block);
  }
  if (newest === null || Number.isNaN(newest.at) || labels.includes(`${answerPrefix}${newest.to}`)) return null;
  return { reason: newest.reason, to: newest.to };
}

type OwedBlock = { at: number; reason: string; to: string };

/**
 * The block a comment is, when it is a block the session left and owes an answer to; its `at` is NaN when its time cannot be read.
 * @param comment the row's comment
 * @param header the start of a block's first line, naming its session
 */
function blockOfComment(comment: RowComment, header: string): OwedBlock | null {
  const owed = /\n\nOwed by `([^`]+)`; the row carries `/.exec(comment.body);
  const first = comment.body.split("\n")[0];
  if (owed === null || !first.startsWith(header)) return null;
  return { at: Date.parse(comment.createdAt), reason: first.slice(header.length), to: owed[1] };
}

/**
 * The newer of two blocks, the first of equal times kept; an unreadable time (NaN) stays, since the newest block is then not known.
 * @param newest the newest block so far, or null when there is none
 * @param block the block to compare with it
 */
function newerBlock(newest: OwedBlock | null, block: OwedBlock): OwedBlock {
  if (newest === null) return block;
  if (Number.isNaN(newest.at)) return newest;
  return Number.isNaN(block.at) || block.at > newest.at ? block : newest;
}
