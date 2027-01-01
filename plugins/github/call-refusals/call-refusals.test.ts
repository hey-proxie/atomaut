/** HEY-692: what GitHub answered a failed `gh` call, as the board's own runner describes it: no token in it, and when a limit returns. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { dependenciesFor } from "../../../src/plugins/activation/loader.ts";
import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import type { ExecOptions, ExecResult } from "../../../src/plugins/manifest/dependencies.types.ts";
import { createCallLedger } from "../../../src/ticket-mode/outside-calls/call-outcomes.ts";
import { GitHubOutageLines } from "../../../src/ticket-mode/outside-calls/outage-lines.ts";
import { createOutsideClient } from "../../../src/ticket-mode/outside-calls/outside-client.ts";
import type { CallRefusal } from "../../../src/ticket-mode/outside-calls/outside-client.types.ts";
import { asyncGhRunner, GhFailureError } from "../gh.ts";
import { counterOf, kindOf, poolOf } from "./call-names.ts";
import type { Probed } from "./call-refusals.test.types.ts";
import { described, PROBE_TIMEOUT_MS } from "./call-refusals.ts";

const NOW = Date.parse("2027-01-01T17:43:00Z");
const RESET = NOW / 1000 + 600;
const EXCEEDED = "API rate limit already exceeded for installation ID 170075049";
const QUERY = ["api", "graphql", "-f", "query={viewer{login}}"];

const head = (status: string, headers: Readonly<Record<string, string | number>> = {}): string =>
  [`HTTP/2.0 ${status}`, "X-Ratelimit-Limit: 5000", ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`), "", "{}"].join("\r\n");
const spent = (remaining = 0): string => head("200 OK", { "X-Ratelimit-Remaining": remaining, "X-Ratelimit-Reset": RESET });
const failed = (stderr: string, stdout = ""): ExecResult => ({ status: 1, stdout, stderr });

/** What the plugin makes of one `gh` call of `asked` that answered `result`, and of a probe that answers `probed`. */
async function refusalOf(result: ExecResult, { asked = QUERY, probed = failed("", spent()) } = {}) {
  const probes: Probed[] = [];
  const run = async (_file: string, arguments_: readonly string[], options?: ExecOptions) => {
    probes.push({ arguments_, options });
    return probed;
  };
  const answer = await described(result, { arguments_: asked, isWrite: false, options: { env: { GH_CONFIG_DIR: "/workers" } } }, { run, now: () => NOW });
  return { refusal: answer.refusal as CallRefusal, probes };
}

test("HEY-692: a GraphQL refusal with a response head gives its status, message and reset, and asks nothing more", async () => {
  const { refusal, probes } = await refusalOf(failed(`gh: ${EXCEEDED}\n`, spent()), { asked: [...QUERY, "-i"] });
  assert.deepEqual(refusal, { kind: "GraphQL read", pool: "graphql", status: 200, message: EXCEEDED, reset: RESET * 1000, isSpent: true });
  assert.equal(probes.length, 0);
});

test("HEY-692: a limit that printed no head asks one real call of its pool, as the same account", async () => {
  const { refusal, probes } = await refusalOf(failed(`GraphQL: ${EXCEEDED}\n`), { asked: ["pr", "list"] });
  assert.deepEqual(refusal, { kind: "gh pr list", pool: "graphql", status: null, message: EXCEEDED, reset: RESET * 1000, isSpent: true });
  assert.deepEqual(probes, [{ arguments_: ["api", "graphql", "-i", "-f", "query={viewer{login}}"], options: { timeoutMs: PROBE_TIMEOUT_MS, countedByCaller: true, env: { GH_CONFIG_DIR: "/workers" } } }]);
  const rest = await refusalOf(failed("gh: API rate limit exceeded (HTTP 403)\n"), { asked: ["api", "repos/a/b"] });
  assert.deepEqual([rest.refusal.status, rest.probes[0].arguments_], [403, ["api", "-i", "user"]]);
  const search = await refusalOf(failed("HTTP 403: API rate limit exceeded (https://api.github.com/search)\n"), { asked: ["search", "prs", "x"] });
  assert.deepEqual([search.refusal.status, search.refusal.message, search.probes[0].arguments_[2]], [403, "API rate limit exceeded", "search/users?q=a&per_page=1"]);
});

test("HEY-692: a spent pool whose head names no reset to speak of gives none", async () => {
  const noReset = failed("", head("403 Forbidden", { "X-Ratelimit-Remaining": 0, "X-Ratelimit-Reset": 0 }));
  const { refusal } = await refusalOf(failed(`GraphQL: ${EXCEEDED}\n`), { probed: noReset });
  assert.equal(refusal.reset, null);
});

test("HEY-692: a pool with calls left gives no reset, retry-after is read first, and the plugin's own token reader is believed", async () => {
  const secondary = failed("gh: You have exceeded a secondary rate limit (HTTP 403)\n");
  const { refusal: left } = await refusalOf(secondary, { probed: failed("", spent(12)) });
  assert.deepEqual([left.reset, left.isSpent], [null, undefined]);
  const { refusal: gateway } = await refusalOf(failed("HTTP 502: Bad Gateway\n", spent()));
  assert.equal(gateway.isSpent, undefined, "only a limit spends an allowance");
  const retryLater = failed("", head("403 Forbidden", { "Retry-After": 30 }));
  const { refusal: later } = await refusalOf(secondary, { probed: retryLater });
  assert.equal(later.reset, NOW + 30_000);
  const { refusal: untimed } = await refusalOf(secondary, { probed: failed("dial tcp: timeout") });
  assert.equal(untimed.reset, null);
  const unminted = failed("no token: rate limited, retry after 2027-01-01T18:00:00Z\n");
  const mint = await refusalOf(unminted, { probed: unminted });
  assert.equal(mint.refusal.reset, Date.parse("2027-01-01T18:00:00Z"));
});

test("HEY-692: a 502 and a timeout are described and ask nothing, and a call that succeeded is left as it is", async () => {
  const gateway = await refusalOf(failed("HTTP 502: Bad Gateway (https://api.github.com/repos/a/b)\n"), { asked: ["api", "repos/a/b"] });
  assert.deepEqual(gateway.refusal, { kind: "REST read", pool: "rest", status: 502, message: "Bad Gateway", reset: null });
  const late = await refusalOf({ status: null, stdout: "", stderr: "spawnSync gh ETIMEDOUT" });
  assert.deepEqual([late.refusal.status, late.refusal.message, late.probes.length, gateway.probes.length], [null, "spawnSync gh ETIMEDOUT", 0, 0]);
  const silent = await refusalOf(failed(""));
  assert.equal(silent.refusal.message, "no message");
  const ok = { status: 0, stdout: "a", stderr: "" };
  assert.equal(await described(ok, { arguments_: QUERY, isWrite: false, options: {} }, { run: async () => ok }), ok);
});

test("HEY-692: calls refused together ask once, and again once that answer is stale", async () => {
  const clock = { at: NOW };
  let asked = 0;
  let answer = spent();
  const run = async () => {
    asked += 1;
    return failed("", answer);
  };
  const ask = (configDirectory = "/workers") =>
    described(failed(`GraphQL: ${EXCEEDED}`), { arguments_: ["pr", "list"], isWrite: false, options: { env: { GH_CONFIG_DIR: configDirectory } } }, { run, now: () => clock.at });
  await Promise.all([ask(), ask(), ask()]);
  assert.equal(asked, 1);
  clock.at = RESET * 1000 - 1;
  await ask();
  assert.equal(asked, 1, "a reset still ahead stands");
  await ask("/reviewer");
  assert.equal(asked, 2, "another account has its own pool");
  clock.at = RESET * 1000;
  answer = spent(3);
  await ask();
  clock.at += 9999;
  await ask();
  assert.equal(asked, 3);
  clock.at += 1;
  await ask();
  assert.equal(asked, 4);
});

test("HEY-692: a call is named and its pool read off its arguments", () => {
  const cases: readonly [string[], boolean, string, string][] = [
    [["pr", "list", "--json", "x"], false, "gh pr list", "graphql"],
    [["pr", "merge", "1"], true, "gh pr merge write", "graphql"],
    [["run", "view", "9"], false, "gh run view", "rest"],
    [["search", "prs", "x"], false, "gh search prs", "search"],
    [["api", "graphql", "-f", "query=mutation { x }"], true, "GraphQL write", "graphql"],
    [["api", "-X", "POST", "repos/a/b/issues"], true, "REST write", "rest"],
    [["api", "/search/issues?q=x"], false, "search read", "search"],
    [["api", "repos/a/research/pulls"], false, "REST read", "rest"],
  ];
  for (const [arguments_, isWrite, kind, pool] of cases) assert.deepEqual([kindOf({ arguments_, isWrite }), poolOf(arguments_)], [kind, pool], arguments_.join(" "));
  assert.deepEqual([counterOf("rest"), counterOf("rest", { GH_CONFIG_DIR: "/w" }), counterOf("graphql", { ATOMAUT_GH_ROLE: "reviewer", GH_CONFIG_DIR: "/w" })], ["rest", "rest@/w", "graphql@reviewer /w"]);
});

/** The board's `gh` runner over a GitHub whose `pr` calls answer `stderr`, with its lines and the commands run. */
function boardOf(stderr: string) {
  const lines: string[] = [];
  const outages = new GitHubOutageLines();
  outages.start({ log: (line) => { lines.push(line); }, undone: () => [] });
  const runs: string[] = [];
  const execAsync = async (_file: string, arguments_: readonly string[]): Promise<ExecResult> => {
    runs.push(arguments_.join(" "));
    return arguments_.includes("pr") ? failed(stderr) : { status: 0, stdout: "ok", stderr: "" };
  };
  const dependencies = dependenciesFor("codeHost", { ...fakePluginDependencies(), execAsync }, createOutsideClient({ ledger: createCallLedger(), outages }));
  return { gh: asyncGhRunner(dependencies), lines, runs };
}

/** The message of the error `call` fails with. */
async function failureOf(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

test("HEY-692: a failed call nobody described carries no refusal at all", () => {
  const { exit } = new GhFailureError(["api", "user"], { status: 1, stdout: "", stderr: "boom" });
  assert.deepEqual(exit, { status: 1, stderr: "boom" });
});

test("HEY-692: through the board's runner one refusal holds GraphQL and not REST, and no line or refusal carries a token GitHub printed", async () => {
  const token = `ghs_${"a1B2".repeat(9)}`;
  const { gh, lines, runs } = boardOf(`GraphQL: API rate limit exceeded for ${token}\n`);
  await failureOf(gh(["pr", "list"]));
  const refused = await failureOf(gh(["pr", "view", "1"]));
  assert.match(refused, /^GitHub is unavailable: its GraphQL limit is reached/);
  assert.equal(await gh(["api", "user"]), "ok");
  assert.deepEqual(runs, ["pr list", "api graphql -i -f query={viewer{login}}", "api user"]);
  assert.equal([refused, ...lines].some((line) => line.includes(token)), false);
  assert.match(lines[0], /^GitHub is not answering GraphQL calls: gh pr list was refused \(no HTTP status, "message left out: it held a secret"/);
});

test("HEY-692: GitHub's line is cut to 200 characters in what is written", async () => {
  const { gh, lines } = boardOf(`GraphQL: API rate limit exceeded ${"now ".repeat(100)}`);
  await failureOf(gh(["pr", "list"]));
  const [, message] = /"([^"]*)"/.exec(lines[0]) ?? [];
  assert.equal(message.length, 200);
});
