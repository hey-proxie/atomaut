// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../../lib/tmp-fixture.ts";
import { createFakeCodeHost, type FakePull } from "../../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../../plugins/fakes/reviewer.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import type { Pool } from "../../pool.ts";
import { poolFixture } from "../../pool-fixture.ts";
import type { Outcome } from "../../queue/queue-entries-and-outcomes.ts";
import { loadReviewerGate, readReviewerMemory, REVIEWER_LOGIN, reviewerMemoryPath, takeReviewerApp, writeReviewerMemory } from "../../reviewer-port/reviewer-port.ts";
import { recordAnswer } from "../../queue/queue-answer.ts";
import { ticketDir } from "../../ticket-source/ticket-paths.ts";
import { ticketReadOf } from "../../ticket-source/ticket-read.ts";

export const REPO = "a11ign/nbl-ui-netbox";
export const HEAD = "h1";
export const MINUTE = 60_000;
export const BODY = "Closes NBF-1\n\n## Outside-Region\n\nnone\n";

/** Lets what the pool started and did not wait for (the round a watch queued and the tick it kicked) finish, so it writes nothing after the test's folder is removed. */
export const settled = async (): Promise<void> => { for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** The clock of the tests, in milliseconds: every look is stamped with it. */
export const clock = { ms: 0 };

/**
 * The verdict file a re-reviewer wrote before the door refused it: the verdict line the door requires, then its reasons.
 * @param word the verdict the line gives
 * @param reasons the reasons after the verdict line
 */
export const refusedFile = (word: "not convinced" | "convinced" | "needs a decision", reasons = "The 200 KB limit is still exceeded: `dist/app.js` is 340 KB."): string =>
  `**Review of #1 at \`${HEAD}\`, by reviewer-1: ${word} (CI run 41)**\n\n${reasons}\n`;

/** The copy the door keeps of a verdict it refuses, as a re-reviewer that was refused leaves it in its checkout: a re-review that ends with none has posted no verdict at all, and is retried. */
export function doorRefusedCopy(): string {
  const file = join(tmpDir("standoff-refused-"), "refused-verdict.md");
  writeFileSync(file, refusedFile("not convinced"));
  return file;
}

/** The login of the reviewer App a host declares, where it is not the default account. */
export const APP_LOGIN = "atomaut-reviewer";

type Options = Readonly<{ login?: string; plan?: string; held?: boolean; rounds?: number; descriptions?: Readonly<Record<string, string>>; tickets?: Record<string, unknown>; tracker?: ReturnType<typeof createFakeTracker>; first?: Readonly<{ state: string; body: string }>; pullBody?: string }>;

/** The machine's planner and its plan pattern, which a stand-off round needs to go to the planner. */
export const PLANNER = { plan: "-plan-[^/]*\\.md$", planner: { run: "Run the planner with: unattended: plan {key} into {dir}", state: "Planned" } };

/** A tracker that holds NBF-1 with `description`, for a test that has the planner's round attach a plan. */
export const trackerWith = (description = ""): ReturnType<typeof createFakeTracker> => createFakeTracker([fakeTicket("NBF-1", { description })]);

/** The reviewer's first review unless a test gives another: the block. */
const BLOCK = { state: "CHANGES_REQUESTED", body: "The bundle is over the plan's 200 KB limit." };

/**
 * A finished run NBF-1 holding pull request 1, whose reviewer posts as `login`, blocked at `HEAD` by the reviewer (or reviewed as `first` says), with `pullBody` as the pull request's description, whose worker has answered with the reply `reply` and ended its round, and whose re-review has been started.
 * The verdict door refuses a second review at an equal patch, so a re-reviewer that was refused leaves only the verdict file it wrote.
 * A pool that restarted after the worker's first round remembers that the block was answered, so the board does not ask for it again.
 * @param given the options the run is set up with
 * @param given.plan a plan the board downloaded before the first review, which the reviewer is briefed with and whose decisions its look keeps
 * @param given.held whether the run holds its pull request as its outcome
 * @param given.rounds the rounds the run has already had
 * @param given.descriptions the ticket descriptions the pool reads, by key
 * @param given.tickets the ticket settings the test overrides
 * @param given.tracker the tracker the run reads its ticket from
 * @param given.first the reviewer's first review: its state and body
 * @param given.pullBody the pull request's description
 * @param given.login the account the reviewer posts as
 */
export async function standoffRun({ plan, held = true, rounds = 0, descriptions = {}, tickets = {}, tracker, first = BLOCK, pullBody = BODY, login = REVIEWER_LOGIN }: Options = {}) {
  const { fixture, host, reviewer, url } = await seedRun({ plan, held, rounds, descriptions, tickets, tracker, pullBody, login });
  const { pull, ref } = await firstReview({ fixture, host, reviewer, url, first, login });
  const pool = fixture.restart({ codeHost: host, reviewer });
  clock.ms = 30 * MINUTE;
  const handles = rereviewHandles({ fixture, pool, host, url, ref, reviewer, tracker });
  handles.endRound();
  return { fixture, host, reviewer, pool, pull, url, ref, ...handles };
}

type Fixture = ReturnType<typeof poolFixture>;
type Host = ReturnType<typeof createFakeCodeHost>;
type Reviewer = ReturnType<typeof createFakeReviewer>;
type Tracker = ReturnType<typeof createFakeTracker>;
type Seed = Readonly<{ plan?: string; held: boolean; rounds: number; descriptions: Readonly<Record<string, string>>; tickets: Record<string, unknown>; tracker?: Tracker; pullBody: string; login: string }>;

async function seedRun({ plan, held, rounds, descriptions, tickets, tracker, pullBody, login }: Seed) {
  await reviewerPostsAs(login);
  clock.ms = 10 * MINUTE;
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false, ...tickets }, now: () => clock.ms, descriptions, ...(tracker === undefined ? {} : { source: tracker }) });
  if (plan !== undefined) writePlanFile(join(ticketDir(fixture.settings, "NBF-1"), "paths"), plan);
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 1, { head: HEAD, body: pullBody, settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  finishRun(fixture, url, { held, rounds });
  return { fixture, host, reviewer, url };
}

function writePlanFile(paths: string, plan: string): void {
  mkdirSync(paths, { recursive: true });
  writeFileSync(join(paths, "NBF-1-0001-plan-first.md"), plan);
}

function finishRun(fixture: Fixture, url: string, given: Readonly<{ held: boolean; rounds: number }>): void {
  const queue = fixture.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 15 * MINUTE, rounds: given.rounds, ...(given.held ? { outcome } : {}) }] });
}

async function firstReview(given: { fixture: Fixture; host: Host; reviewer: Reviewer; url: string; first: Readonly<{ state: string; body: string }>; login: string }): Promise<{ pull: FakePull; ref: { pr: string; head: string } }> {
  const { fixture, host, reviewer, url, first, login } = given;
  const pool = fixture.restart({ codeHost: host, reviewer });
  const pull = host.pullAt(url)!;
  const ref = { pr: url, head: HEAD };
  await pool.reviewNewHeads();
  reviewer.wrote(ref, null);
  postFirstReview({ host, url, login, first });
  await pool.reviewNewHeads();
  rememberResumed(fixture.settings.stateDir, `${url}@${HEAD}`);
  return { pull, ref };
}

function postFirstReview({ host, url, login, first }: { host: Host; url: string; login: string; first: Readonly<{ state: string; body: string }> }): void {
  const pull = host.pullAt(url)!;
  clock.ms = 20 * MINUTE;
  pull.reviews = [{ author: login, state: first.state, commit: HEAD, at: clock.ms, body: first.body }];
  pull.view = { reviews: [{ author: { login }, state: first.state, body: first.body }] };
}

function rememberResumed(stateDir: string, key: string): void {
  const memoryPath = reviewerMemoryPath(stateDir);
  const { memory } = readReviewerMemory(memoryPath);
  memory.resumed.add(key);
  writeReviewerMemory(memoryPath, memory);
}

function rereviewHandles(given: { fixture: Fixture; pool: Pool; host: Host; url: string; ref: { pr: string; head: string }; reviewer: Reviewer; tracker: Tracker | undefined }) {
  const { fixture, pool, host, url, ref, reviewer, tracker } = given;
  const reply = replyOn(host, url);
  return {
    entry: () => entryOf(fixture),
    reply,
    endRound: endRoundOf(fixture),
    startRereview: startRereviewWith(pool, reply),
    refuseRereview: refuseRereviewWith(pool, reviewer, ref),
    decide: decideWith(fixture, pool, tracker),
  };
}

const entryOf = (fixture: Fixture) => fixture.store.get().entries[0];

function replyOn(host: Host, url: string) {
  const pull = host.pullAt(url)!;
  return (text: string, minute = 25): void => {
    pull.replies = [...pull.replies, { author: "worker-bot", at: minute * MINUTE, url: `${url}#c${minute}`, text }];
  };
}

function endRoundOf(fixture: Fixture) {
  return (): void => fixture.store.set({ ...fixture.store.get(), entries: [{ ...entryOf(fixture), phase: "finished", finishedAt: clock.ms }] });
}

function startRereviewWith(pool: Pool, reply: ReturnType<typeof replyOn>) {
  return async (text: string): Promise<void> => {
    reply(text);
    await pool.reviewNewHeads();
    clock.ms += MINUTE;
  };
}

function refuseRereviewWith(pool: Pool, reviewer: Reviewer, ref: { pr: string; head: string }) {
  return async (text: string | null = refusedFile("not convinced"), name = "refused-verdict.md"): Promise<void> => {
    let file: string | null = null;
    if (text !== null) {
      file = join(tmpDir("standoff-verdict-"), name);
      writeFileSync(file, text);
    }
    reviewer.wrote(ref, file);
    await pool.reviewNewHeads();
  };
}

function decideWith(fixture: Fixture, pool: Pool, tracker: Tracker | undefined) {
  return async (description: string): Promise<void> => {
    await tracker?.updateTicketText?.("NBF-1", { description });
    fixture.store.set(recordAnswer(fixture.store.get(), "NBF-1", ticketReadOf({ description }, clock.ms)));
    await pool.reviewNewHeads();
    clock.ms += MINUTE;
  };
}

/** Makes `login` the account the reviewer posts as: a declared App, or the default when `login` is it. The gate must be loaded first, since loading takes the host's own declaration. */
export async function reviewerPostsAs(login: string): Promise<void> {
  await loadReviewerGate();
  takeReviewerApp({ app: login === REVIEWER_LOGIN ? null : { appId: "1", keyPath: "/scratch/reviewer.pem", slug: login } });
}
