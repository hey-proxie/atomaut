// @ts-check
/** module: the board the tests of `follow_pr` share: a pool over the in-memory code host and reviewer, whose run NBF-1 holds pull request 11, beside pull request 12, which no run opened */
import { present } from "../../lib/present.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import type { FakePull } from "../../plugins/fakes/code-host.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";
import { loadSignals } from "../board-signals/store.ts";
import { board } from "../pull-routes/pull-review-route-fixture.ts";
import { REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import type { ClockReader, FollowBoardOptions, Said } from "./fixture.types.ts";
import { loadFollowed } from "./store.ts";

/** The board, with pull request 12 at head `h1`, `over` laid on it, its checks still running unless `over` says otherwise; `dependencies` replaces parts of the pool's. */
export async function followBoard({ dependencies = {}, ...over }: FollowBoardOptions = {}) {
  const clock = { now: 1000 };
  const run = greenBoard(await board({ now: () => clock.now, ...dependencies }));
  const { url } = run.host.seedPull(run.repo, 12, { head: "h1", settled: false, trust: "inside", ...over });
  const { stateDir } = run.fixture.settings;
  return {
    ...run, clock, url, stateDir, pull: present(run.host.pullAt(url), "the pull request at the followed url"), ...drivenBy(run, url, () => clock.now),
    followed: () => loadFollowed(stateDir).map((pull) => pull.url),
    items: () => attentionItems({ asks: [], queue: { entries: [], paused: false, max: 3 }, health: null, signals: loadSignals(stateDir) }, clock.now),
    startedOn: () => run.reviewer.started.filter(({ pr }) => pr === url).map(({ head }) => head),
  };
}

/** `run`, with its default branch read and no check red on it. */
function greenBoard(run: Awaited<ReturnType<typeof board>>): Awaited<ReturnType<typeof board>> {
  run.host.seedDefaultBranch(run.repo, []);
  return run;
}

/**
 * The pull requests a list answer carries, none when it carries none.
 *
 * @param reply the status and the answer of the list route
 */
const pullsOf = (reply: [number, Said]) => reply[1].pulls ?? [];

/** The person's calls about the pull request at `url` on the board `run`, at the time `now` says, its sweep of green heads, and a restart of its pool, which the later calls and sweeps go to. */
function drivenBy(run: Awaited<ReturnType<typeof board>>, url: string, now: ClockReader) {
  const pool = { current: run.pool };
  const routes = { source: {} as never, now, codeHost: run.host, repositories: async () => [run.repo] };
  const send = async (method: string, path: string, body = {}) => (await mcpRoutes({ ...routes, following: pool.current.following }, { method, path, body })) as [number, Said];
  return {
    follow: (body = {}) => send("POST", "/api/pulls/follow", { pull: url, confirm: true, ...body }),
    list: async () => pullsOf(await send("GET", "/api/pulls/followed")),
    sweep: () => pool.current.startGreenReviewers(),
    restartPool: () => { pool.current = run.restartBoard(); },
  };
}

/** The reviewer's review of `head` that asks for changes, with `body`. */
export const changesAt = (head: string, body: string): FakePull["reviews"][number] => ({ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: head, at: 500, body });
