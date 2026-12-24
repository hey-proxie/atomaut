/**
 * What the board says of each project checkout (HEY-247): one host alert per project, raised in this order, the first that holds.
 *
 * 1. THE LAST RUN OF THE DECLARED COMMAND FAILED, or the pass stood aside: at once, with the command and why, because the reason is already known and an hour would only hide it.
 * 2. THE CHECKOUT IS MORE THAN {@link BEHIND_LIMIT_MS} BEHIND origin's default branch, by the age of the oldest first-parent commit it lacks. A project that declares no `beforeTick` is said so, and raises this one only while its `HEAD` is detached: a
 *    checkout on a branch with no mover is somebody's working copy, and a permanent banner about it would be noise.
 * 3. THE PROJECT DECLARES A MOVER AND ORIGIN WAS NOT FETCHED FOR MORE THAN {@link BEHIND_LIMIT_MS}. Without this a dead network would read as "current".
 *
 * THE READING IS LOCAL: git in the checkout and the record the pass kept, and never a fetch, because each host read is given five seconds. A checkout that is not a git repository, or has no origin ref yet, says nothing.
 */
import { defaultGit, type Git } from "../worktree-ready/worktree.ts";
import { behindOf, isDetached, knownOriginRef } from "./behind.ts";
import { projectsOfHost, type ProjectCheckout } from "./projects.ts";
import { readRecord, type CheckoutRecord } from "./record.ts";

/** How far behind, or how long unchecked, a project checkout may be before the board says so: an hour. */
export const BEHIND_LIMIT_MS = 60 * 60_000;

/** One project checkout's alert: the project's id and the sentence. */
export type CheckoutAlert = Readonly<{ id: string; sentence: string }>;

/** What the reading needs: the host file, and the seams (this machine's when absent): git, the clock, and the projects. */
export type ReadingDeps = Readonly<{ hostPath: string; git?: Git; now?: () => number; projects?: () => readonly ProjectCheckout[] }>;

/** What one project's sentence is read from: the project, how the board names it in a sentence, and git and the clock. */
type Subject = Readonly<{ project: ProjectCheckout; named: string; git: Git; now: () => number }>;

/**
 * The alerts of the project checkouts of the host file, none for a project that is well.
 * @param deps the host file and the seams
 * @returns one alert for each project that needs one
 */
export async function projectCheckoutAlerts(deps: ReadingDeps): Promise<readonly CheckoutAlert[]> {
  const { git = defaultGit, now = Date.now, projects = () => projectsOfHost(deps.hostPath) } = deps;
  const alerts: CheckoutAlert[] = [];
  for (const project of projects()) {
    const alert = await alertOf({ project, named: `The project checkout ${project.checkout} (${project.id})`, git, now });
    if (alert !== null) alerts.push(alert);
  }
  return alerts;
}

/**
 * The alert of a project, or `null` when its checkout is well or git cannot be read there.
 * @param subject the project and the seams
 */
async function alertOf(subject: Subject): Promise<CheckoutAlert | null> {
  const sentence = await sentenceOf(subject).catch(() => null);
  return sentence === null ? null : { id: subject.project.id, sentence };
}

/**
 * The sentence for a project, or `null` when its checkout is well. Throws when git cannot be read there, which the caller counts as nothing to say.
 * @param subject the project and the seams
 */
async function sentenceOf(subject: Subject): Promise<string | null> {
  const { project, named, git } = subject;
  const record = await readRecord(project.checkout);
  if (project.beforeTick !== null && record.run?.ok === false) return failedSentence(named, record.run);
  const ref = await knownOriginRef(git, project.checkout, record.ref);
  if (ref === null) return null;
  return (await behindSentence(subject, ref)) ?? staleFetchSentence(subject, record);
}

/**
 * The sentence for a command that did not move the checkout.
 * @param named how the sentence names the checkout
 * @param run the last run
 */
function failedSentence(named: string, run: NonNullable<CheckoutRecord["run"]>): string {
  return `${named} was not moved by its beforeTick \`${run.command}\`: ${run.line ?? "no reason was recorded"}. The board tries again every ten minutes, and until it works it may be reading an old declaration.`;
}

/**
 * The sentence for a checkout more than an hour behind, or `null`: a project with no `beforeTick` is reported only while its `HEAD` is detached.
 * @param subject the project and the seams
 * @param ref origin's default branch as the checkout knows it
 */
async function behindSentence(subject: Subject, ref: string): Promise<string | null> {
  const { project, named, git, now } = subject;
  if (project.beforeTick === null && !(await isDetached(git, project.checkout))) return null;
  const behind = await behindOf(git, project.checkout, ref);
  if (behind === null || now() - behind.since <= BEHIND_LIMIT_MS) return null;
  const nothingMoves = project.beforeTick === null ? " The project declares no beforeTick, so nothing moves it." : "";
  return `${named} is ${behind.commits} commit${behind.commits === 1 ? "" : "s"} behind ${ref}, the oldest from ${hoursSince(behind.since, now())} ago, so the board may be reading an old declaration.${nothingMoves}`;
}

/**
 * The sentence for a mover whose origin was not fetched for more than an hour, or `null`.
 * @param subject the project and the seams
 * @param record what the pass kept
 */
function staleFetchSentence(subject: Subject, record: CheckoutRecord): string | null {
  const { project, named, now } = subject;
  if (project.beforeTick === null || passNotRunYet(record)) return null;
  if (record.fetchedAt !== null && now() - record.fetchedAt <= BEHIND_LIMIT_MS) return null;
  const last = record.fetchedAt === null ? "has never been fetched" : `was last fetched ${hoursSince(record.fetchedAt, now())} ago`;
  return `${named} could not be checked against origin: it ${last}${record.fetchError === null ? "" : ` (${record.fetchError})`}, so the board cannot tell whether it is current.`;
}

/**
 * Whether the pass has not gone through the project yet, so that nothing is known of its fetches.
 * @param record what the pass kept
 */
const passNotRunYet = (record: CheckoutRecord): boolean => record.fetchedAt === null && record.fetchError === null;

/**
 * Whole hours from `then` to `now`, as `26 h`, and at least `1 h`.
 * @param then the earlier time (ms)
 * @param now the later time (ms)
 */
const hoursSince = (then: number, now: number): string => `${Math.max(1, Math.floor((now - then) / 3_600_000))} h`;
