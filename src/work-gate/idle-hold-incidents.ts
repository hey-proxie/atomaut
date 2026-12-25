/**
 * Imports no `work-gate.ts`, on purpose: `org-health.ts` does, and is a cycle, so the first repository's name and the order cap arrive as arguments.
 */
import { holdersOf, holdReasonOf, idleHoldIncident, IDLE_HOLD_CLASS } from "../pulls/pr-hold-state.ts";
import type { IdleHoldIncident } from "../pulls/pr-hold-state.types.ts";
import { isItemWait, MANUAL_WAIT_HOURS } from "../holds/wait-condition.ts";
import type { WaitFacts } from "../holds/wait-condition.types.ts";
import { declaredClosedRows } from "../row-claim/file-overlap-rule.ts";
import { subjectMention, subjectRef } from "../review/review-attribution.ts";

/** Who hears about it: `ceo`, who takes every `org-health` signal (`org-health.ts`'s `OFFERED_TO`, restated because that file's graph reaches this one's importer). */
const REPORTED_TO = "ceo";

/** An incident, and who holds the pull request (the prompt names them) and which repository's key names it (the order's subject). */
export type HeldIncident = IdleHoldIncident & { holders: string[]; repoKey: string | undefined };

type Raw = { number: number; labels?: unknown[]; body?: unknown; comments?: unknown[]; repo?: string; repoKey?: string; updatedAt?: unknown };

/**
 * The `owner/repo` a pull request is in: only a keyed one carries its own, the rest are the first repository's (`readRefFacts` keys the open lists the same way).
 *
 * @param pr the open pull request, as the open lists hold it
 * @param repo the first repository's `owner/repo`
 */
const repoOf = (pr: Raw, repo: string): string => (pr.repoKey && pr.repo ? pr.repo : repo);

const labelNames = (pr: Raw): string[] => (pr.labels ?? []).map((label) => String((label as { name?: unknown } | null)?.name ?? label));

/**
 * THE INCIDENTS OF ONE TICK, from the pull requests it read and the facts its wait read gathered.
 *
 * THE PULL REQUESTS THAT CLOSE THE TARGET are the open ones whose body DECLARES `Closes #N` against the target's repository (`declaredClosedRows`, the reader the claim and the milestone
 * clock use): the tick holds their bodies already, where the take-time read asks GitHub for `closedByPullRequestsReferences`.
 *
 * `pr-hold.ts` refuses an impossible hold only when it is taken, so a hold taken before that, or one written by hand, is found only here. It makes no API call of its own: a target the open lists did not hold is looked up in the facts the wait read already gathered.
 *
 * A target the facts do not hold, and a hold naming more than one condition, are silence and not an incident: an unknown is not proof that a hold is long, and one of several conditions being worked may end it. It never throws: a detector that can crash the tick stops every order behind it.
 *
 * @param options the tick's reads, its clock and its log
 * @param options.prs every open pull request the wait read saw, or `null` when that list was refused
 * @param options.facts the wait read's facts, or `null` when it was refused
 * @param options.now the tick's time in ms
 * @param options.repo the first repository's `owner/repo` (a pull request without a `repo` is its own, and a bare `#n` names the held pull request's repository)
 * @param options.log where a line goes, stderr by default
 */
export function idleHoldIncidents({ prs, facts, now, repo, log = (line) => process.stderr.write(line) }:
  { prs: Raw[] | null; facts: WaitFacts | null; now: number; repo: string; log?: (line: string) => void; }): HeldIncident[] {
  if (prs === null || facts === null) return [];
  return incidentsOfTick({ prs, facts, now, repo, log });
}

function incidentsOfTick({ prs, facts, now, repo, log }: { prs: Raw[]; facts: WaitFacts; now: number; repo: string; log: (line: string) => void; }): HeldIncident[] {
  try {
    const openItems = new Set(prs.map((pr) => `${repoOf(pr, repo)}#${Number(pr.number)}`));
    return prs.flatMap((pr) => incidentOf(pr, { prs, facts, now, repo, openItems }, log));
  } catch (err) {
    log(`idle-hold: could not run (${String((err as Error)?.message ?? err).split("\n")[0].slice(0, 160)}) -- no incident this tick.\n`);
    return [];
  }
}

type TickContext = { prs: Raw[]; facts: WaitFacts; now: number; repo: string; openItems: Set<string>; };

function incidentOf(pr: Raw, ctx: TickContext, log: (line: string) => void): HeldIncident[] {
  const labels = labelNames(pr);
  const holders = holdersOf(labels).map((label) => label.slice(label.indexOf(":") + 1));
  if (holders.length === 0) return [];
  return incidentOrSilence(pr, { labels, holders, ctx }, log);
}

function incidentOrSilence(pr: Raw, { labels, holders, ctx }: { labels: string[]; holders: string[]; ctx: TickContext; }, log: (line: string) => void): HeldIncident[] {
  try {
    return readHoldIncident(pr, { labels, holders, ctx });
  } catch (err) {
    log(`idle-hold: could not read ${subjectMention({ repoKey: pr.repoKey, number: pr.number })} (${String((err as Error)?.message ?? err).split("\n")[0].slice(0, 160)}) -- it is not read as clear.\n`);
    return [];
  }
}

function readHoldIncident(pr: Raw, { labels, holders, ctx }: { labels: string[]; holders: string[]; ctx: TickContext; }): HeldIncident[] {
  const { reason, waits, since } = holdReasonOf(pr as Parameters<typeof holdReasonOf>[0]);
  const [wait] = waits;
  const isUnusableHold = reason !== "until" || waits.length !== 1 || !isItemWait(wait) || wait.state !== "closed";
  if (isUnusableHold) return [];
  const targetRepo = wait.repo ?? ctx.repo;
  if (ctx.openItems.has(`${targetRepo}#${wait.number}`) || !Object.hasOwn(ctx.facts.items, wait.key)) return [];
  const incident = idleHoldIncident({ pr: { number: Number(pr.number), repo: repoOf(pr, ctx.repo) }, labels, since },
    { wait: { ...wait, repo: targetRepo, key: `${targetRepo}#${wait.number}` }, fact: ctx.facts.items[wait.key] },
    { now: ctx.now, openPullRequests: closingPullRequestsOf(ctx.prs, { number: wait.number, targetRepo, repo: ctx.repo }) });
  return incident === null ? [] : [{ ...incident, holders, repoKey: pr.repoKey === undefined || pr.repoKey === "" ? undefined : pr.repoKey }];
}

function closingPullRequestsOf(prs: Raw[], { number, targetRepo, repo }: { number: number; targetRepo: string; repo: string; }) {
  return prs
    .filter((other) => declaredClosedRows(String(other.body ?? ""), { prRepo: repoOf(other, repo), trackerRepo: targetRepo }).includes(number))
    .map((other) => ({ number: Number(other.number), repo: repoOf(other, repo) }));
}

/**
 * ONE ORDER PER HOLD, to `ceo`, oldest first so a cap drops the youngest. `discriminator` is the incident's own `key`, STABLE FOR ONE HOLD (the pull request, the target and the date the hold was
 * taken, never the minutes), so the same hold seen on every tick is one key and the suppression table (`org-health-suppression.ts`) lets it through once a window. The prompt names the numbers and the
 * three ways out, and says the gate does not lift it.
 *
 * It never lifts the hold: lifting is a write with its own row, and `liftResolvedHolds` lifts only a hold whose condition is true, which this case cannot be.
 * The `causeKey` spells the class out as a literal, because `org-health-suppression.test.ts` discovers classes by that literal.
 *
 * @param incidents the held incidents `idleHoldIncidents` found this tick
 * @param options the order cap
 * @param options.limit the most orders offered in one tick
 */
export function idleHoldOrders(incidents: HeldIncident[], { limit }: { limit: number; }): any[] {
  const seen = new Set<string>();
  return [...incidents].sort((a, b) => b.minutes - a.minutes || a.key.localeCompare(b.key)).flatMap((incident) => {
    if (seen.has(incident.key)) return [];
    seen.add(incident.key);
    return [holdOrderFor(incident)];
  }).slice(0, limit);
}

function holdOrderFor(incident: HeldIncident) {
  const mention = subjectMention({ repoKey: incident.repoKey, number: incident.pr.number });
  return { session: REPORTED_TO, cause: "org-health", subject: `${IDLE_HOLD_CLASS}-${subjectRef(incident.repoKey, incident.pr.number)}`, discriminator: incident.key,
    prompt: `ORG HEALTH: A HOLD ON A ROW NOBODY IS WORKING (class \`${IDLE_HOLD_CLASS}\`, chairman). ${mention} has been held by ${incident.holders.map((h) => `\`${h}\``).join(", ")} for ${incident.minutes} `
      + `minutes on \`${incident.target}\`: ${incident.reason}. WAYS OUT, in the order to try them: have the row claimed (an unclaimed \`ready\` row is \`product-manager\`'s to offer); merge ${mention} `
      + `first and let the row rebase when it lands (a row that lands after has nothing to wait for); or re-take the hold with \`--until=manual\`, which is counted and expires after ${MANUAL_WAIT_HOURS} hours. `
      + "THE GATE DOES NOT LIFT THIS HOLD: lifting is the holder's, and it stands until one of the three happens. This order stops when the target is claimed, a pull request closes it, or the hold ends.",
    causeKey: `${REPORTED_TO}/org-health/hold-on-idle-row@${incident.key}` };
}
