// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a stand-in; nothing is spawned and nothing reaches the network
/** HEY-75: no `gh` call of a doctor row goes out with no token, and a rate-limited refusal says when to ask again. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import type { ExecOptions, ExecResult } from "../../../src/plugins/manifest.ts";
import { rateLimitedUntilIn } from "../app-token-program.ts";
import { doctorGhDependencies, rateLimitsAsWarnings } from "./doctor-gh.ts";
import type { GhAnswer } from "./doctor-gh.types.ts";

const done = (stdout = ""): ExecResult => ({ status: 0, stdout, stderr: "" });
const refused = (stderr: string): ExecResult => ({ status: 1, stdout: "", stderr });
const RATE_LIMIT = refused("gh: API rate limit exceeded for 203.0.113.7 (HTTP 403)");

const SIGNED_OUT = "the gh account in /workers/gh is not signed in, so GitHub was not asked";

test("an account with no token is not asked anything: the call answers why, and only `gh auth token` was run", async () => {
  await assertNotAsked(refused("no oauth token found for github.com"));
  await assertNotAsked(done("\n"));
});

/** Every call of an environment whose `gh auth token` answers `token` is refused, and nothing else is run. */
async function assertNotAsked(token: ExecResult): Promise<void> {
  const { asked, deps } = guarded(() => token);
  const options = { env: { GH_CONFIG_DIR: "/workers/gh" } };
  const together = await Promise.all([deps.execAsync("gh", ["api", "user"], options), deps.execAsync("gh", ["api", "graphql"], options)]);
  const inTurn = [deps.exec("gh", ["repo", "list"], options), deps.exec("gh", ["repo", "list"], options)];
  assert.deepEqual([...together, ...inTurn].map(({ status, stderr }) => [status, stderr]), Array.from({ length: 4 }, () => [1, SIGNED_OUT]));
  assert.deepEqual(asked, ["gh auth token", "gh auth token"], "once for each environment, of the two ways of running");
  const { stderr } = await deps.execAsync("gh", ["api", "user"]);
  assert.match(stderr, /^the gh account in \/own is not signed in/);
}

/** The guarded deps over a `gh` that answers `answer`, and each call it was really asked, sync and async alike. */
function guarded(answer: GhAnswer) {
  const asked: string[] = [];
  const exec = (file: string, commandArguments: readonly string[], options: ExecOptions = {}): ExecResult => {
    asked.push(`${file} ${commandArguments.join(" ")}`);
    return answer(commandArguments.join(" "), options);
  };
  return { asked, deps: doctorGhDependencies(fakePluginDependencies({ exec, execAsync: async (...call) => exec(...call), env: { GH_CONFIG_DIR: "/own" } })) };
}

test("a wrapper's refusal and a gh that cannot start keep their own words, and the call is not made", async () => {
  await assertKeptWords(refused("gh: refusing, no workspace id and no GH_CONFIG_DIR"));
  await assertKeptWords({ status: null, stdout: "", stderr: "spawn gh ENOENT" });
});

async function assertKeptWords(token: ExecResult): Promise<void> {
  const { asked, deps } = guarded(() => token);
  const { stderr } = await deps.execAsync("gh", ["api", "user"]);
  assert.equal(stderr, token.stderr);
  assert.equal(deps.exec("gh", ["api", "user"]).stderr, token.stderr);
  assert.deepEqual(asked, ["gh auth token", "gh auth token"]);
}

test("a call that names its token, a command that asks GitHub nothing and another program are not checked", async () => {
  const { asked, deps } = guarded(() => done("x"));
  await deps.execAsync("gh", ["api", "user"], { env: { GH_TOKEN: "t" } });
  deps.exec("gh", ["extension", "list"]);
  deps.exec("gh", ["auth", "token"]);
  await deps.execAsync("git", ["remote"]);
  assert.deepEqual(asked, ["gh api user", "gh extension list", "gh auth token", "git remote"]);
});

test("a rate-limited refusal says the latest reset of the pools with nothing left", async () => {
  const pools = done(JSON.stringify({ resources: { core: { remaining: 0, reset: 1_800_000_000 }, graphql: { remaining: 0, reset: 1_800_000_060 }, search: { remaining: 5, reset: 1_900_000_000 } } }));
  assert.deepEqual(await limited(pools), ["rate limited, retry after 2027-01-15T08:01:00Z", "rate limited, retry after 2027-01-15T08:01:00Z"]);
});

test("a secondary limit, with no pool empty or no answer about them, says a minute from now", async () => {
  await assertAMinute(done(JSON.stringify({ resources: { core: { remaining: 5, reset: 1_800_000_000 } } })));
  await assertAMinute(refused("HTTP 500"));
  await assertAMinute(done("not JSON"));
});

async function assertAMinute(pools: ExecResult): Promise<void> {
  const before = Date.now();
  const said = await limited(pools);
  const waits = said.map((line) => Date.parse(rateLimitedUntilIn(line) ?? "") - before);
  assert.ok(waits.every((wait) => wait >= 59_000 && wait <= 61_000), String(waits));
}

/** What a call refused for a rate limit says, sync and async, where `gh api rate_limit` answers `pools`. */
async function limited(pools: ExecResult): Promise<string[]> {
  const { deps } = guarded((said) => {
    if (said === "auth token") return done("ghs_x");
    return said === "api rate_limit" ? pools : RATE_LIMIT;
  });
  const syncStderr = deps.exec("gh", ["api", "user"]).stderr;
  const { stderr } = await deps.execAsync("gh", ["api", "user"]);
  return [syncStderr, stderr];
}

test("a call that succeeds is never a rate limit, and another refusal keeps its words", async () => {
  const { asked, deps } = guarded((said) => (said === "api user" ? done("rate limit") : (said === "auth token" ? done("t") : refused("HTTP 404"))));
  const { stdout } = await deps.execAsync("gh", ["api", "user"]);
  assert.equal(stdout, "rate limit");
  const { stderr } = await deps.execAsync("gh", ["api", "repos/a/b"]);
  assert.equal(stderr, "HTTP 404");
  assert.ok(!asked.includes("gh api rate_limit"));
});

test("a failing row whose detail says it was rate limited is a warning with no repair, and every other row is as it was", () => {
  const repair = { item: "access", says: "x" } as const;
  const rows = [{ name: "a", ok: false, detail: "unknown: rate limited, retry after 2027-01-15T08:00:00Z", fix: "mend it", repair },
    { name: "b", ok: false, detail: "acme has no project board #1", fix: "make one" }, { name: "c", ok: true, detail: "rate limit", fix: null }];
  assert.deepEqual(rateLimitsAsWarnings(rows), [{ name: "a", ok: true, warning: true, detail: "could not check: rate limited, retry after 2027-01-15T08:00:00Z", fix: "run `atomaut doctor` again after that time" }, rows[1], rows[2]]);
});

test("a write the routing wrapper holds for a rate limit keeps the wrapper's own words, so nobody makes it twice", async () => {
  const held: ExecResult = { status: 75, stdout: "", stderr: "gh: API rate limit exceeded\ngh: QUEUED, NOT SENT: GitHub refused this call for a primary rate limit; do not repeat the command." };
  const { asked, deps } = guarded((said) => (said === "auth token" ? done("t") : held));
  const { stderr } = await deps.execAsync("gh", ["api", "graphql"]);
  assert.equal(stderr, held.stderr);
  assert.equal(deps.exec("gh", ["api", "graphql"]).stderr, held.stderr);
  assert.ok(!asked.includes("gh api rate_limit"));
});
