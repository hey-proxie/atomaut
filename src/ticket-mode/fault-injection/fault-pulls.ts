// @ts-check
/**
 * The code host is the contract's in-memory fake, unwrapped. Every fault is something GitHub says through the contract's own fields, and the fake passes the code host conformance suite (`fault-pulls.test.ts` runs it on a fake seeded this way), so no member of it is replaced.
 */
import { present } from "../../lib/present.ts";
import type { FailingCheck, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { fakePullUrl, queueFailureKey } from "../../plugins/fakes/code-host.ts";
import type { Cancelling, EjectInput, FixtureCodeHost, FixtureWorld, Pull, PullLinks } from "./fault-pulls.types.ts";

/** The repository the fixture's pull requests are opened in. */
export const FIXTURE_REPOSITORY = "fixture/app";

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

/** The log of a test that failed on the code. */
const TEST_LOG = ["##[group]Run pnpm test", "not ok 1 - the fixture's feature", "AssertionError: expected 1 to equal 2", "##[error]Process completed with exit code 1."].join("\n");

/** The pull request number of `key`'s run: the digits of its key. PURE. */
const numberOf = (key: string): number => Number(key.replaceAll(/\D/g, ""));

/** What sets the head a fix was pushed as apart from every pull request's first head. */
const FIXED_HEAD_OFFSET = 5000;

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
  host.seedDefaultBranch(FIXTURE_REPOSITORY, []);
  const world: FixtureWorld = { host, tracker, pulls: new Map(), seen: { reruns: 0, rearms: 0 } };
  return {
    open: (key: string, now: number): string => openPull(world, key, now),
    step: (): void => stepWorld(world),
    pushFix: (key: string): void => pushFixOf(world, key),
    ...faultsOn(world),
    ...answersOf(world),
  };
}

/** What a scenario does to a pull request of `world` to hold its merge back. */
function faultsOn(world: FixtureWorld) {
  return {
    cancelCheck: (url: string, cancelling: Cancelling): void => cancelCheckOf(world, url, cancelling),
    eject: (url: string, removal: Pick<QueueRemoval, "reason" | "actor">, now: number): void => ejectPull(world, { url, removal, now }),
    conflict: (url: string): void => conflictPull(world, url),
    failCheck: (url: string, now: number): void => failCheckOf(world, url, now),
  };
}

/** What the fixture, the checks and the ledger read of the pull requests of `world`: `keyOf` is the ticket whose run opened an address, `stateOf` what a write on it answers (the head, the check's attempt, the merge queue's removals). */
function answersOf(world: FixtureWorld) {
  return {
    allMerged: (): boolean => isAllMerged(world),
    keyOf: (url: string): string => pullOfAddress(world, url)?.key ?? url,
    stateOf: (url: string): string => stateOfAddress(world, url),
    opened: () => world.pulls.values().map(({ key, url }) => ({ key, url, isMerged: pullAt(world.host, url).state === "merged" })).toArray(),
  };
}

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

/**
 * The base moved under a pull request: it conflicts, and updating its branch from the base conflicts too.
 * @param world the pull requests and their code host
 * @param world.host the code host
 * @param url the pull request
 */
function conflictPull({ host }: FixtureWorld, url: string): void {
  Object.assign(pullAt(host, url).feedback, { conflicting: true, mergeable: false, blocked: true });
  host.branchUpdates.answers.set(url, { kind: "conflict" });
}

/**
 * The required check of a pull request's head is red, with its job's log, which holds the merge back.
 * @param world the pull requests and their code host
 * @param world.host the code host
 * @param url the pull request
 * @param now when the check finished
 */
function failCheckOf({ host }: FixtureWorld, url: string, now: number): void {
  const job = jobUrl(pullAt(host, url).number, 1);
  host.checksAndClaims.logs.set(job, TEST_LOG);
  Object.assign(pullAt(host, url).feedback, { blocked: true, failing: ["gate"], failures: [{ name: "gate", detailsUrl: job }], failedAt: now });
}

/**
 * The worker of `key` fixed what held its pull request, a conflict or a red check, and pushed. Nothing for one that nothing holds.
 * @param world the pull requests and their code host
 * @param world.host the code host
 * @param world.pulls the pull requests the fixture opened
 * @param key the ticket of the worker
 */
function pushFixOf({ host, pulls }: FixtureWorld, key: string): void {
  const own = pulls.values().filter((each) => each.key === key);
  for (const { url } of own) pushHead(host, url);
}

/**
 * A new head, approved, that merges cleanly and whose checks pass.
 * @param host the code host
 * @param url the held pull request
 */
function pushHead(host: FixtureCodeHost, url: string): void {
  const held = pullAt(host, url);
  if (held.feedback.conflicting !== true && (held.feedback.failing ?? []).length === 0) return;
  held.head = headOf(held.number + FIXED_HEAD_OFFSET);
  held.reviews = held.reviews.map((review) => ({ ...review, commit: held.head }));
  Object.assign(held.feedback, { conflicting: false, mergeable: true, blocked: false, failing: [], failures: [], failedAt: null });
  host.branchUpdates.answers.delete(url);
}

/**
 * The pull request an address is of: its own address, or a check run's job page under the fixture's repository.
 * @param world the pull requests the fixture opened
 * @param world.pulls the pull requests, by their address
 * @param address the pull request's or the job page's `address`
 */
function pullOfAddress({ pulls }: FixtureWorld, address: string): Pull | undefined {
  return pulls.get(address) ?? pulls.values().find(({ key }) => address.includes(`/actions/runs/${numberOf(key)}00`));
}

function stateOfAddress(world: FixtureWorld, address: string): string {
  const pull = pullOfAddress(world, address);
  if (pull === undefined) return "";
  const { head, queue } = pullAt(world.host, pull.url);
  return `head ${head}, attempt ${pull.attempt ?? 1}, ${queue?.removals.length ?? 0} removals`;
}

function cancelCheckOf({ host, pulls }: FixtureWorld, url: string, cancelling: Cancelling): void {
  const pull = present(pulls.get(url), "the pull request the fixture opened");
  pull.cancelling = cancelling;
  const cancelled: FailingCheck = { name: "gate", detailsUrl: jobUrl(pullAt(host, url).number, 1) };
  Object.assign(pullAt(host, url).feedback, { blocked: true, cancelledRequired: [cancelled] });
}

function ejectPull({ host }: FixtureWorld, { url, removal, now }: EjectInput): void {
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
  if (pull.cancelling !== undefined && isRerunAsked(host, pull.url, seen.reruns)) rerun(pull, held);
  if (isRearmAsked(host, pull.url, seen.rearms)) held.queue = { queued: true, removals: held.queue?.removals ?? [] };
  const isBlocked = held.feedback.blocked === true || held.queue?.queued === false || host.queues.held.has(pull.url);
  if (isBlocked) return;
  held.state = "merged";
  tracker.linkPull(pull.key, pull.url, "merged");
}

/**
 * The rerun the board asked for: it goes green, or is cancelled again, which is the check's next attempt.
 * @param pull the run's pull request, `pull`
 * @param held the code host's own record of it
 */
function rerun(pull: Pull, held: ReturnType<typeof pullAt>): void {
  if (pull.cancelling === "once") Object.assign(held.feedback, { blocked: false, cancelledRequired: [] });
  else Object.assign(pull, { attempt: (pull.attempt ?? 1) + 1 });
}

function isAllMerged({ host, pulls }: FixtureWorld): boolean {
  return pulls.values().every(({ url }) => pullAt(host, url).state === "merged");
}

function pullAt(host: FixtureCodeHost, url: string) {
  return present(host.pullAt(url), "the pull request seeded in the fake host");
}

function isRerunAsked(host: FixtureCodeHost, url: string, seen: number): boolean {
  return host.checksAndClaims.runReruns.slice(seen).flat().includes(jobUrl(pullAt(host, url).number, 1));
}

function isRearmAsked(host: FixtureCodeHost, url: string, seen: number): boolean {
  return host.stackMerges.requests.slice(seen).some((request) => fakePullUrl(request.repo, request.number) === url);
}

/** The `ready-pr` outcome a run's worker ends with once it opened `url`. PURE. */
export const readyPr = (url: string) => ({ kind: "ready-pr", prs: [{ repo: FIXTURE_REPOSITORY, url }], reason: "fault-injection fixture: the scripted worker opened its pull request" }) as const;
