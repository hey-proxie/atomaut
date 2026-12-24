// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the pull requests are the code host contract's in-memory fake's; nothing reaches GitHub
/**
 * The code host is the contract's in-memory fake, unwrapped. Every fault is something GitHub says through the contract's own fields, and the fake passes the code host conformance suite (`fault-pulls.test.ts` runs it on a fake seeded this way), so no member of it is replaced.
 */
import type { FailingCheck, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { createFakeCodeHost, fakePullUrl, queueFailureKey } from "../../plugins/fakes/code-host.ts";
import type { PullState } from "../../plugins/contracts/tracker.ts";

/** The repository the fixture's pull requests are opened in. */
export const FIXTURE_REPOSITORY = "fixture/app";

/** The fake code host a fixture instance's board reads. */
type FixtureCodeHost = ReturnType<typeof createFakeCodeHost>;

/** What a fault does to a pull request's check: cancelled once, so the board's rerun goes green, or cancelled on every run, so no rerun helps. */
type Cancelling = "once" | "always";

/** The tracker a fixture instance's board reads, as far as it links each pull request to its ticket: the contract's fake, or another tracker's world (`FixtureTracker` of `fixture-instance.ts`). */
type PullLinks = Readonly<{ linkPull: (key: string, url: string, state: PullState) => void }>;

/** A pull request of a run, as the fixture opened it: its ticket, its address, and the fault on its check, if any. */
type Pull = { key: string; url: string; cancelling?: Cancelling };

/** The account GitHub's merge queue removes pull requests as. */
export const QUEUE_ACTOR = "github-merge-queue[bot]";

/** The log of a job that failed before the code ran: the registry did not list a version published minutes before (A11-295, a11ign/agent-org#1939), as pnpm reports it. */
const REGISTRY_LOG = ["##[group]Run pnpm install --frozen-lockfile", " ERR_PNPM_NO_MATCHING_VERSION  No matching version found for @typescript-eslint/types@8.72.1", "##[error]Process completed with exit code 1."].join("\n");

/**
 * The address of the job page of a run of a check on a pull request's head. PURE.
 * @param number the pull request's number
 * @param run the number of the run of the check
 */
const jobUrl = (number: number, run: number): string => `https://github.com/${FIXTURE_REPOSITORY}/actions/runs/${number}00${run}/job/${number}00${run}1`;

/** The pull request number of `key`'s run: the digits of its key. PURE. */
const numberOf = (key: string): number => Number(key.replace(/\D/g, ""));

/** The head commit of pull request `number`: a full commit id, so the card's short form names the pull request. PURE. */
const headOf = (number: number): string => `f1c5${String(number).padStart(4, "0")}`.padEnd(40, "0");

/** The merge group commit the merge queue tested pull request `number` in when it removed it. PURE. */
export const groupCommitOf = (number: number): string => `9e0c${String(number).padStart(4, "0")}`.padEnd(40, "0");

/**
 * The pull requests a fixture's runs open, over `host`, linked on `tracker`, and how GitHub moves them.
 * The tracker links each pull request as Linear's GitHub integration does, and the board reads a merge from the tracker, not from the code host.
 * GitHub answers what the board asked: a rerun it asked for of a cancelled run goes green, a pull request it asked to arm again is back in the merge queue, and an approved, armed pull request that nothing blocks merges. Nothing else moves a pull request, so one the board does nothing for stays where the fault left it, and the report says whether the board said why.
 * A removal for failed checks is the registry's: the install failed before the code ran.
 * @param host the code host the board reads
 * @param tracker the tracker's links to each pull request
 */
export function pullWorld(host: FixtureCodeHost, tracker: PullLinks) {
  const world: FixtureWorld = { host, tracker, pulls: new Map(), seen: { reruns: 0, rearms: 0 } };
  return {
    open: (key: string, now: number): string => openPull(world, key, now),
    cancelCheck: (url: string, cancelling: Cancelling): void => cancelCheckOf(world, url, cancelling),
    eject: (url: string, removal: Pick<QueueRemoval, "reason" | "actor">, now: number): void => ejectPull(world, { url, removal, now }),
    step: (): void => stepWorld(world),
    allMerged: (): boolean => allMergedIn(world),
  };
}

/** What `pullWorld` keeps: the code host and the tracker, the pull requests it opened, and the counts of the reruns and re-arms the board has been answered for. */
type FixtureWorld = Readonly<{ host: FixtureCodeHost; tracker: PullLinks; pulls: Map<string, Pull>; seen: { reruns: number; rearms: number } }>;

function openPull({ host, tracker, pulls }: FixtureWorld, key: string, now: number): string {
  const number = numberOf(key);
  const head = headOf(number);
  const { url } = host.seedPull(FIXTURE_REPOSITORY, number, {
    head, files: [`src/${key.toLowerCase()}.ts`], reviews: [{ author: "fixture-reviewer", state: "APPROVED", commit: head, at: now }], merge: { armed: true, mergeable: true },
    feedback: { verdictAtHead: "approved", reviewDecision: "approved", approvedAtHead: true, armed: true, blocked: false },
  });
  pulls.set(url, { key, url });
  tracker.linkPull(key, url, "open");
  return url;
}

function cancelCheckOf({ host, pulls }: FixtureWorld, url: string, cancelling: Cancelling): void {
  const pull = pulls.get(url)!;
  pull.cancelling = cancelling;
  const cancelled: FailingCheck = { name: "gate", detailsUrl: jobUrl(pullAt(host, url).number, 1) };
  Object.assign(pullAt(host, url).feedback, { blocked: true, cancelledRequired: [cancelled] });
}

function ejectPull({ host }: FixtureWorld, { url, removal, now }: Readonly<{ url: string; removal: Pick<QueueRemoval, "reason" | "actor">; now: number }>): void {
  const number = pullAt(host, url).number;
  const groupCommit = groupCommitOf(number);
  const job = jobUrl(number, 9);
  host.queues.failures.set(queueFailureKey(url, groupCommit), { runId: number, runUrl: job.slice(0, job.indexOf("/job/")), jobs: [{ name: "install", step: "Install", detailsUrl: job }] });
  host.checksAndClaims.logs.set(job, REGISTRY_LOG);
  const removals = pullAt(host, url).queue?.removals ?? [];
  pullAt(host, url).queue = { queued: false, removals: [...removals, { at: now, groupCommit, ...removal }] };
}

function stepWorld(world: FixtureWorld): void {
  const { host, pulls, seen } = world;
  for (const pull of pulls.values()) stepPull(world, pull);
  seen.reruns = host.checksAndClaims.runReruns.length;
  seen.rearms = host.stackMerges.requests.length;
}

function stepPull({ host, tracker, seen }: FixtureWorld, pull: Pull): void {
  const held = pullAt(host, pull.url);
  if (held.state !== "open") return;
  if (pull.cancelling === "once" && rerunAsked(host, pull.url, seen.reruns)) Object.assign(held.feedback, { blocked: false, cancelledRequired: [] });
  if (rearmAsked(host, pull.url, seen.rearms)) held.queue = { queued: true, removals: held.queue?.removals ?? [] };
  const blocked = held.feedback.blocked === true || held.queue?.queued === false;
  if (blocked) return;
  held.state = "merged";
  tracker.linkPull(pull.key, pull.url, "merged");
}

function allMergedIn({ host, pulls }: FixtureWorld): boolean {
  return [...pulls.values()].every(({ url }) => pullAt(host, url).state === "merged");
}

function pullAt(host: FixtureCodeHost, url: string) {
  return host.pullAt(url)!;
}

function rerunAsked(host: FixtureCodeHost, url: string, seen: number): boolean {
  return host.checksAndClaims.runReruns.slice(seen).flat().some((run) => run === jobUrl(pullAt(host, url).number, 1));
}

function rearmAsked(host: FixtureCodeHost, url: string, seen: number): boolean {
  return host.stackMerges.requests.slice(seen).some((request) => fakePullUrl(request.repo, request.number) === url);
}

/** The `ready-pr` outcome a run's worker ends with once it opened `url`. PURE. */
export const readyPr = (url: string) => ({ kind: "ready-pr", prs: [{ repo: FIXTURE_REPOSITORY, url }], reason: "fault-injection fixture: the scripted worker opened its pull request" }) as const;
