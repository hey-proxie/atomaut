// @ts-check
/**
 * Which of a repository's decisions are in force: accepted, in scope, not superseded, not past `review-by`, every path of its scope still there, and no other one disagreeing with it.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { decisionOf } from "./decision-file.ts";
import { GUIDANCE_FOLDER } from "./git-source.ts";
import type { Decision, DecisionContext, Decisions, GuidanceSource, Unused } from "./guidance.types.ts";
import { isSameQuestion } from "./question-match.ts";

const DECISIONS_FOLDER = `${GUIDANCE_FOLDER}/decisions/`;

const isDecisionFile = (path: string): boolean => path.startsWith(DECISIONS_FOLDER) && path.endsWith(".md") && !path.endsWith("/README.md");

const isInLabels = (decision: Decision, labels: readonly string[]): boolean => decision.labels.length === 0 || decision.labels.some((label) => labels.includes(label));

const isUnder = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);

const isOverlapping = <T>(first: readonly T[], second: readonly T[], meets: (a: T, b: T) => boolean): boolean =>
  first.length === 0 || second.length === 0 || first.some((a) => second.some((b) => meets(a, b)));

/** What a decision decides: its `## Decision` section, else its whole body, with the layout taken out. */
function verdictOf({ body }: Decision): string {
  const section = /^##[ \t]+Decision[ \t]*$([\s\S]*?)(?=^##[ \t]|(?![\s\S]))/m.exec(body)?.[1];
  return (section ?? body).replaceAll(/\s+/g, " ").trim().toLowerCase();
}

/** Two decisions that answer one question differently for some of the same work. PURE. */
const isConflicting = (first: Decision, second: Decision): boolean =>
  isSameQuestion(first.question, second.question)
  && isOverlapping(first.paths, second.paths, (a, b) => isUnder(a, b) || isUnder(b, a))
  && isOverlapping(first.labels, second.labels, (a, b) => a === b)
  && verdictOf(first) !== verdictOf(second);

/** Why a decision that is accepted and not superseded is still not to be relied on, or null. */
async function staleness(decision: Decision, source: GuidanceSource, today: string): Promise<string | null> {
  if (decision.reviewBy !== undefined && decision.reviewBy < today) return `it was to be reviewed by ${decision.reviewBy}`;
  const found = await Promise.all(decision.paths.map((path) => source.exists(path)));
  const gone = decision.paths.find((_, index) => !found[index]);
  return gone === undefined ? null : `its scope names \`${gone}\`, which is gone`;
}

/** Every decision file of the repository, read; one that cannot be is among the unused. */
async function readDecisions(source: GuidanceSource): Promise<Readonly<{ read: Decision[]; unreadable: Unused[] }>> {
  const read: Decision[] = [];
  const unreadable: Unused[] = [];
  for (const { path } of source.files.filter((file) => isDecisionFile(file.path))) {
    const found = await attemptAsync(async () => decisionOf(path, await source.read(path)));
    if (found.ok) read.push(found.value);
    else unreadable.push({ path, why: `it cannot be read: ${messageOf(found.error).split("\n", 1)[0]}` });
  }
  return { read, unreadable };
}

/**
 * The repository's decisions as they stand for work with these labels today.
 * @param source the repository's guidance
 * @param context today's date and the tickets' labels
 * @param context.today today, `YYYY-MM-DD`
 * @param context.labels the labels of the tickets the work is for
 */
export async function decisionsIn(source: GuidanceSource, { today, labels }: DecisionContext): Promise<Decisions> {
  const { read, unreadable } = await readDecisions(source);
  const accepted = read.filter((decision) => decision.status === "accepted");
  const replaced = new Set(accepted.flatMap((decision) => decision.supersedes));
  const standing = await Promise.all(accepted.filter((decision) => !replaced.has(decision.id) && isInLabels(decision, labels))
    .map(async (decision) => ({ decision, stale: await staleness(decision, source, today) })));
  const fresh = standing.filter(({ stale }) => stale === null).map(({ decision }) => decision);
  const stale = standing.flatMap(({ decision, stale: why }) => (why === null ? [] : [{ path: decision.path, why }]));
  const conflicts = fresh.flatMap((decision) => {
    const others = fresh.filter((other) => other !== decision && isConflicting(decision, other)).map((other) => `\`${other.path}\``);
    return others.length === 0 ? [] : [{ path: decision.path, why: `it disagrees with ${others.join(" and ")}` }];
  });
  const usable = fresh.filter((decision) => conflicts.every(({ path }) => path !== decision.path));
  return { usable, unused: [...unreadable, ...stale, ...conflicts] };
}
