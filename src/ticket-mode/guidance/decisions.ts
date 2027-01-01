// @ts-check
/**
 * Which of a repository's decisions are in force: accepted, in scope, not superseded, not past `review-by`, every path of its scope still there, and no other one disagreeing with it.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { decisionOf } from "./decision-file.ts";
import { GUIDANCE_FOLDER } from "./git-source.ts";
import type { Decision, DecisionContext, Decisions, GuidanceSource, Meets, ReadDecisions, Unused } from "./guidance.types.ts";
import { isSameQuestion } from "./question-match.ts";

const DECISIONS_FOLDER = `${GUIDANCE_FOLDER}/decisions/`;

/**
 * The repository's decisions as they stand for work with these labels today.
 * @param source the repository's guidance
 * @param context today's date and the tickets' labels
 * @param context.today today, `YYYY-MM-DD`
 * @param context.labels the labels of the tickets the work is for, or null for every decision
 */
export async function decisionsIn(source: GuidanceSource, { today, labels }: DecisionContext): Promise<Decisions> {
  const { read, unreadable } = await readDecisions(source);
  const standing = standingOf(read).filter((decision) => isInLabels(decision, labels));
  const judged = [];
  for (const decision of standing) judged.push({ decision, why: await staleness(decision, source, today) });
  const fresh = judged.filter(({ why }) => why === null).map(({ decision }) => decision);
  const stale = judged.flatMap(({ decision, why }) => (why === null ? [] : { path: decision.path, why }));
  const conflicts = conflictsOf(fresh);
  return { usable: fresh.filter((decision) => conflicts.every(({ path }) => path !== decision.path)), unused: [...unreadable, ...stale, ...conflicts] };
}

/**
 * Every decision file of the repository, read; one that cannot be is among the unreadable.
 * @param source the repository's guidance
 */
export async function readDecisions(source: GuidanceSource): Promise<ReadDecisions> {
  const paths = source.files.map(({ path }) => path).filter((path) => isDecisionFile(path));
  const found = [];
  for (const path of paths) found.push({ path, got: await attemptAsync(async () => decisionOf(path, await source.read(path))) });
  return { read: found.flatMap(({ got }) => (got.ok ? got.value : [])),
    unreadable: found.flatMap(({ path, got }) => (got.ok ? [] : { path, why: `it cannot be read: ${messageOf(got.error).split("\n", 1)[0]}` })) };
}

const isDecisionFile = (path: string): boolean => path.startsWith(DECISIONS_FOLDER) && path.endsWith(".md") && !path.endsWith("/README.md");

/** Of the decisions `read`, the accepted ones no accepted one replaces. PURE. */
export function standingOf(read: readonly Decision[]): Decision[] {
  const accepted = read.filter((decision) => decision.status === "accepted");
  const replaced = new Set(accepted.flatMap((decision) => decision.supersedes.filter((id) => id !== decision.id)));
  return accepted.filter((decision) => !replaced.has(decision.id));
}

export const isInLabels = (decision: Decision, labels: DecisionContext["labels"]): boolean => labels === null || decision.labels.length === 0 || decision.labels.some((label) => labels.includes(label));

/**
 * Why `decision`, accepted and not superseded, is still not to be relied on `today`, its paths looked for in `source`; or null.
 */
async function staleness(decision: Decision, source: GuidanceSource, today: string): Promise<string | null> {
  if (decision.reviewBy < today) return `it was to be reviewed by ${decision.reviewBy}`;
  const paths = await Promise.all(decision.paths.map(async (path) => ({ path, isHeld: await source.exists(path) })));
  const gone = paths.find(({ isHeld }) => !isHeld);
  return gone === undefined ? null : `its scope names \`${gone.path}\`, which is gone`;
}

/** The `fresh` decisions that disagree with another, each naming which. PURE. */
function conflictsOf(fresh: readonly Decision[]): Unused[] {
  return fresh.flatMap((decision) => {
    const others = fresh.filter((other) => other !== decision && isConflicting(decision, other)).map((other) => `\`${other.path}\``);
    return others.length === 0 ? [] : { path: decision.path, why: `it disagrees with ${others.join(" and ")}` };
  });
}

/**
 * Two decisions that answer one question differently for some of the same work. PURE.
 * @param first one decision
 * @param second the other
 */
const isConflicting = (first: Decision, second: Decision): boolean =>
  isSameQuestion(first.question, second.question)
  && isOverlapping(first.paths, second.paths, (one, two) => isUnder(one, two) || isUnder(two, one))
  && isOverlapping(first.labels, second.labels, (one, two) => one === two)
  && verdictOf(first) !== verdictOf(second);

/** Whether the scopes `first` and `second` share some work by `isMet`: an empty one is the whole repository. PURE. */
const isOverlapping = <T>(first: readonly T[], second: readonly T[], isMet: Meets<T>): boolean =>
  first.length === 0 || second.length === 0 || first.some((one) => second.some((two) => isMet(one, two)));

const isUnder = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);

/** What a decision decides: its `## Decision` section, else its whole `body`, with the layout taken out. PURE. */
export function verdictOf({ body }: Decision): string {
  const section = /^##[ \t]+Decision[ \t]*$([\s\S]*?)(?=^##[ \t]|(?![\s\S]))/m.exec(body)?.[1];
  return (section ?? body).replaceAll(/\s+/g, " ").trim().toLowerCase();
}
