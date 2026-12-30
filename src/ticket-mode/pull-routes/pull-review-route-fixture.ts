// @ts-check
/** module: the board the tests of a person's review ask share (HEY-5): a pool over the in-memory code host and reviewer, with the finished run NBF-1 holding pull request 11, and the states of its review they start from */
import assert from "node:assert/strict";

import { present } from "../../lib/present.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { APP_LOGIN, reviewerPostsAs } from "../pool/standoff/pool-standoff-fixture.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { ticketTextRead } from "../queue/ticket-reads/queue-held-text.ts";
import { readReviewerMemory, REVIEWER_LOGIN, reviewerMemoryPath } from "../reviewer-port/reviewer-port.ts";
import { realOriginRun, reviewedRepositoriesOf, warmOrigins } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import type { BlockedBoardOptions, Said } from "./pull-review-route-fixture.types.ts";
import { pullRoute } from "./pull-route.ts";


export const HEAD = "h1";

export const SHA = "8a0b74f5aaaa";
export const NAMED = "755772d0bbbb";
export const RULED = "## Done-when\n\nThe list sorts by name.\n\n## Decisions (Ann, 2026-12-22)\n\n* **Decision:** Keep it.\n";
export const NAMES = `**Review of #11 at \`${NAMED.slice(0, 8)}\`, by reviewer-1: not convinced**`;

const ASKS = `**Review of #11 at \`${HEAD}\`, by reviewer-1: needs a decision (CI run 41)**\n\nReading 1: hold the plan. Reading 2: accept the departure.\n`;

/** A board whose pull request's only review, at {@link HEAD}, is the declared reviewer App's `needs a decision`, on a head whose first reviewer has gone. */
export async function askedBoard(): Promise<Awaited<ReturnType<typeof board>>> {
  const run = await board({}, APP_LOGIN);
  await run.ask();
  run.reviewer.wrote(run.ref, null);
  await run.reviewer.close(run.ref);
  run.pull.reviews = [{ author: APP_LOGIN, state: "COMMENTED", commit: HEAD, at: 50, body: ASKS }];
  return run;
}

/** A board whose reviewer was started at `briefed` and ended, then blocked `head` with `body` as the review; `later` is the ticket the tracker holds after the block. */
export async function blockedBoard({ head = HEAD, briefed = head, body = "", later = RULED }: BlockedBoardOptions = {}) {
  const tracker = createFakeTracker([fakeTicket("NBF-1", { description: "## Done-when\n\nThe list sorts by name.\n" })]);
  const run = await board({ source: tracker });
  run.pull.head = briefed;
  await run.ask();
  run.reviewer.wrote({ pr: run.url, head: briefed }, null);
  await run.reviewer.close({ pr: run.url, head: briefed });
  run.pull.head = head;
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: head, at: 50, body }];
  await tracker.updateTicketText("NBF-1", { description: later });
  return Object.assign(run, { tracker });
}

/** The copy the run of `run` holds of its ticket, moved on as the sweep of a blocked pull request moves it. */
export const copyMoved = (run: Awaited<ReturnType<typeof board>>) => run.fixture.store.set(ticketTextRead(run.fixture.store.get(), "NBF-1", { description: RULED, updatedAt: null }));

/**
 * A pool whose reviewer is a fake, with the finished run NBF-1 holding pull request 11, at {@link HEAD} and green.
 * @param dependencies replaces parts of the pool's
 * @param login the account the reviewer posts as
 */
export async function board(dependencies: Partial<PoolDependencies> = {}, login: string = REVIEWER_LOGIN) {
  const seeded = await seededPull(login);
  const { fixture, host, reviewer, url } = seeded;
  const restart = () => fixture.restart({ codeHost: host, reviewer, ...dependencies });
  const pool = restart();
  const file = reviewerMemoryPath(fixture.settings.stateDir);
  const memory = () => readReviewerMemory(file).memory;
  return { ...seeded, ...askersOf(seeded, pool), pool, pull: present(host.pullAt(url), "the pull request at the fixture url"), memory, file, restartBoard: restart, ref: { pr: url, head: HEAD } };
}

/** The code host, reviewer and pool fixture of {@link board}, with the finished run holding its pull request and the reviewer posting as `login`. */
async function seededPull(login: string) {
  await reviewerPostsAs(login);
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, descriptions: { "NBF-1": "## Done-when\n\nThe list sorts by name.\n" } });
  const host = createFakeCodeHost("worker-bot");
  const { listed, repo } = await sweptBy(fixture.settings.clones);
  const { url } = host.seedPull(repo, 11, { head: HEAD, body: "Closes NBF-1\n", settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  finishRun(fixture, url);
  return { fixture, host, reviewer, url, repo, listed };
}

/** Finishes the run of `fixture` with the pull request at `url` as its own. */
function finishRun(fixture: ReturnType<typeof poolFixture>, url: string): void {
  const queue = fixture.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 15, outcome }] });
}

/**
 * The ways a test asks for a review of the pull request at `url`, of the repository `repo` on the code host `host`, with `pool` to start it.
 * @param over the routes the request is made through
 * @param body the request body
 */
const postTo = async (over: Parameters<typeof pullRoute>[0], body: Record<string, unknown>) => (await pullRoute(over, "POST", { path: "/api/pulls/review", body, query: new URLSearchParams() })) as [number, Said];

function askersOf({ host, repo, url }: Awaited<ReturnType<typeof seededPull>>, pool: ReturnType<ReturnType<typeof poolFixture>["restart"]>) {
  const routes = { source: {} as never, now: () => 100, codeHost: host, repositories: async () => [repo] };
  const post = (body: Record<string, unknown>) => postTo({ ...routes, review: pool.review }, body);
  const ask = (more: Record<string, unknown> = {}) => post({ pull: url, confirm: true, ...more });
  return { post, postWithoutReview: (body: Record<string, unknown>) => postTo(routes, body), ask };
}

/**
 * The repositories a sweep of a pool with `clones` lists, and the one among them that is the clone `nbl-ui-netbox`. Its owner is the declared project's, which differs by the run (HEY-147: a reviewer's run declared another, the sweep
 * never listed the hardcoded one, and a test waited three days for its read). Asked of the gate, so after {@link reviewerPostsAs} has loaded it.
 */
async function sweptBy(clones: Readonly<Record<string, string>>) {
  const listed = reviewedRepositoriesOf(clones, await warmOrigins(clones, realOriginRun));
  const repository = listed.find((repository) => repository.endsWith("/nbl-ui-netbox"));
  assert.ok(repository, `the sweep lists no nbl-ui-netbox: ${listed.join(", ")}`);
  return { listed, repo: repository };
}
