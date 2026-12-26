// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.

/**
 * One input for each arm and condition of `item_list_limit_ok`: `-5` takes `abc`'s arm, `1000` the upper bound `51` takes, and `-L` alone `--limit`'s.
 * The wrapper reads every `--limit` the call carries and refuses on any bad one, so one call shows that each of these is good.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { parseLedger } from "../../gh-ledger/parse-ledger.ts";
import { oncePerInput } from "../../lib/git/once-per-input.test.support.ts";
import { settle } from "../../gh-ledger/settle-points.ts";
import type { ListingHostOptions } from "./gh-project-item-list.types.ts";

const WRAPPER_TEXT = readFileSync(fileURLToPath(new URL("../../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
const WRAPPER = (() => {
  const rendered = join(temporaryDirectoryForFile("gh-project-item-list-render-"), "gh");
  writeFileSync(rendered, WRAPPER_TEXT.replaceAll(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

const RESET = 1792096579;
const PIN = "2026-10-15T20:01:00Z";

/** The debug head `GH_DEBUG=api` prints for a listing: two requests (the project lookup, then the items), the last one's counter at 54. */
const debugHead = () => [
  "* Request at 2026-10-15 20:37:23.410730272 +0100 BST m=+0.077036412",
  "* Request to https://api.github.com/graphql",
  "> POST /graphql HTTP/1.1",
  "> Authorization: token ████████████████████",
  "GraphQL query:",
  "query UserOrgOwner($login:String!){user(login: $login){login,id}}",
  "GraphQL variables: {\"login\":\"a11ign\"}",
  "< HTTP/2.0 200 OK",
  "< X-Ratelimit-Resource: graphql",
  "< X-Ratelimit-Used: 3",
  `< X-Ratelimit-Reset: ${RESET}`,
  "",
  "{\"data\":{\"user\":{\"login\":\"a11ign\"}}}",
  "* Request took 276.596551ms",
  "* Request at 2026-10-15 20:37:23.687753566 +0100 BST m=+0.354059726",
  "* Request to https://api.github.com/graphql",
  "> POST /graphql HTTP/1.1",
  "< HTTP/2.0 200 OK",
  "< X-Ratelimit-Resource: graphql",
  "< X-Ratelimit-Used: 54",
  `< X-Ratelimit-Reset: ${RESET}`,
  "",
  "{\"data\":{\"node\":{\"items\":{\"nodes\":[]}}}}",
  "* Request took 1.540438101s",
  "",
].join("\n");

/**
 * A host with a stub `gh-real`. The stub logs each call (its arguments and the `GH_DEBUG` it was run with) to `calls`; under `GH_DEBUG=api` it prints
 * the debug head `debug` holds to stderr, and otherwise prints `reply` to stderr; it prints `ITEMS` on stdout and exits with `status`.
 *
 * @param given the stub's settings, all of them optional
 * @param given.reply the text the stub prints to stderr when it is not run under `GH_DEBUG=api`
 * @param given.status the exit status the stub returns
 */
const host = ({ reply = "", status = 0 }: ListingHostOptions = {}) => {
  const root = temporaryDirectory("gh-project-item-list-1510-");
  const config = join(root, "cfg");
  mkdirSync(config);
  writeFileSync(join(config, "hosts.yml"), "github.com:\n    user: a11ign-ai-workers\n    oauth_token: not-a-token\n");
  const calls = join(root, "calls");
  const debug = join(root, "debug");
  const replyFile = join(root, "reply");
  writeFileSync(debug, debugHead());
  writeFileSync(replyFile, reply);
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh",
    String.raw`{ printf 'ARGS'; for a in "$@"; do printf '<%s>' "$a"; done; printf '\nGH_DEBUG=%s\n--\n' "$GH_DEBUG"; } >> "${calls}"`,
    `if [ "$GH_DEBUG" = api ]; then cat "${debug}" >&2; fi`,
    `cat "${replyFile}" >&2`,
    String.raw`printf 'ITEMS\n'`,
    `exit ${status}`, ""].join("\n"), { mode: 0o755 });
  const environment = { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: config, HERDR_WORKSPACE_ID: "w9", A11Y_GH_READ_CACHE: "off", A11Y_GH_LEDGER: join(config, "gh-calls.tsv"), A11Y_GH_LEDGER_NOW: PIN };
  const runWith = (extra: Record<string, string>, ...arguments_: string[]) => {
    const spawned = spawnSync("sh", [WRAPPER, ...arguments_], { encoding: "utf8", env: { ...environment, ...extra }, input: "", cwd: root });
    return { status: spawned.status, stderr: spawned.stderr, stdout: spawned.stdout };
  };
  const run = (...arguments_: string[]) => runWith({}, ...arguments_);
  return {
    run,
    runWith,
    env: environment,
    ledger: environment.A11Y_GH_LEDGER,
    calls: () => (existsSync(calls) ? readFileSync(calls, "utf8") : ""),
    lines: () => (existsSync(environment.A11Y_GH_LEDGER) ? readFileSync(environment.A11Y_GH_LEDGER, "utf8").split("\n").filter(Boolean).map((line) => line.split("\t")) : []),
  };
};

const HELPERS = ["row-file --promote=<n>", "board-snapshot"];

test("(a) a listing with no --limit is refused: named helper, no call, no ledger line", () => {
  const rig = host();
  const result = rig.run("project", "item-list", "1", "--owner", "a11ign");
  assert.notEqual(result.status, 0);
  for (const helper of HELPERS) assert.match(result.stderr, new RegExp(helper.replaceAll(/[<>+*?]/g, String.raw`\$&`)));
  assert.equal(rig.calls(), "", "the stub must never be reached");
  assert.deepEqual(rig.lines(), [], "a refused call writes no ledger line");
  assert.equal(result.stdout, "");
});

/** One `--limit 50` listing with a reading of the counter before it in the ledger, read by the two (b) tests below. */
const listed = oncePerInput(() => {
  const rig = host();
  const before = ["2026-10-15T20:00:00Z", "a11ign-ai-workers", "graphql", "", "0", "api graphql", "w9", "-", "-", "-", "2", String(RESET)].join("\t");
  writeFileSync(rig.ledger, `${before}\n`);
  const result = rig.run("project", "item-list", "1", "--owner", "a11ign", "--limit", "50", "--format", "json");
  return { result, calls: rig.calls(), lines: rig.lines().slice(1), ledger: readFileSync(rig.ledger, "utf8") };
});

test("(b) --limit 50 reaches the stub with the debug head, and its line is priced off the pool's counter", () => {
  const { result, calls, lines } = listed();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "ITEMS\n", "the stdout is the stub's, unchanged");
  assert.equal(result.stderr, "", "the debug head is taken out of the caller's stderr");
  assert.match(calls, /ARGS<project><item-list><1><--owner><a11ign><--limit><50><--format><json>\nGH_DEBUG=api\n/);
  assert.equal(lines.length, 1);
  assert.equal(lines[0][2], "graphql", "priced as graphql, not graphql?");
  assert.equal(lines[0][10], "54", "the pool's counter after the call");
  assert.equal(lines[0][11], String(RESET));
});

test("(b) the ledger reads the points one --limit 50 call cost: the counter's movement since the reading before it", () => {
  const { result, ledger } = listed();
  assert.equal(result.status, 0, result.stderr);
  const entries = settle(parseLedger(ledger));
  const listing = entries.find((entry) => entry.command.startsWith("project item-list"));
  assert.ok(listing, "the listing has a line");
  assert.equal(listing.settled, "read");
  assert.equal(listing.cost, 52, "54 - 2");
});

test("(b) a caller who set GH_DEBUG=api still gets its line priced, and keeps its own debug head on stderr", () => {
  const rig = host();
  const result = rig.runWith({ GH_DEBUG: "api" }, "project", "item-list", "1", "--owner", "a11ign", "--limit", "50");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, debugHead(), "the caller's own debug head is not taken out of its stderr");
  assert.match(rig.calls(), /\nGH_DEBUG=api\n--\n/);
  const lines = rig.lines();
  assert.equal(lines.length, 1);
  assert.equal(lines[0][2], "graphql");
  assert.equal(lines[0][10], "54", "the pool's counter after the call, read off the caller's own head");
});

test("(c) a caller who set GH_DEBUG to anything but api is refused before the call: its head would hide the pool's counter", () => {
  const rig = host();
  const result = rig.runWith({ GH_DEBUG: "http" }, "project", "item-list", "1", "--owner", "a11ign", "--limit", "50");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /refusing 'gh project item-list' with GH_DEBUG=http/);
  assert.equal(rig.calls(), "", "the stub must never be reached");
  assert.deepEqual(rig.lines(), [], "a refused call writes no ledger line");
});

test("(b) the caller's stderr is kept when the debug head is not in it: a plain error passes through", () => {
  const rig = host({ reply: "gh: something else went wrong\n", status: 1 });
  const result = rig.run("project", "item-list", "1", "--owner", "a11ign", "--limit", "50");
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "gh: something else went wrong\n");
});

test("(c) --limit over 50 (every spelling), 0 and a missing value are refused before any call", () => {
  const refused: string[][] = [
    ["--limit", "51"], ["--limit", "50", "--limit=51"], ["-L", "51"], ["--limit", "50", "-L51"], ["--limit", "0"], ["--limit", "abc"],
    ["--limit", "51", "--limit", "50"], ["--limit", "50", "--limit"],
  ];
  for (const flags of refused) assertRefusedBeforeCall(flags);
});

function assertRefusedBeforeCall(flags: string[]) {
  const rig = host();
  const result = rig.run("project", "item-list", "1", "--owner", "a11ign", ...flags);
  assert.notEqual(result.status, 0, `refused: ${flags.join(" ")}`);
  assert.match(result.stderr, /refusing 'gh project item-list'/, flags.join(" "));
  assert.equal(rig.calls(), "", `no call: ${flags.join(" ")}`);
  assert.deepEqual(rig.lines(), [], `no line: ${flags.join(" ")}`);
}

test("(c) a limit of 50 or less in every spelling is allowed", () => {
  const rig = host();
  const flags = ["--limit", "50", "--limit=50", "-L", "50", "-L50", "--limit", "1", "--limit=050"];
  const result = rig.run("project", "item-list", "1", "--owner", "a11ign", ...flags);
  assert.equal(result.status, 0, `allowed: ${flags.join(" ")}: ${result.stderr}`);
  assert.ok(rig.calls().startsWith(`ARGS<project><item-list><1><--owner><a11ign>${flags.map((flag) => `<${flag}>`).join("")}\n`), `reached the stub as typed: ${rig.calls()}`);
});

test("(d) project item-add and issue view are untouched: they reach the stub without GH_DEBUG and keep their lines", () => {
  const rig = host();
  const add = rig.run("project", "item-add", "1", "--owner", "a11ign", "--url", "https://github.com/a11ign/agent-org/issues/1510");
  assert.equal(add.status, 0, add.stderr);
  const view = rig.run("issue", "view", "1510", "--repo", "a11ign/agent-org");
  assert.equal(view.status, 0, view.stderr);
  assert.match(rig.calls(), /ARGS<project><item-add>.*\nGH_DEBUG=\n--\n/);
  assert.match(rig.calls(), /ARGS<issue><view><1510><--repo><a11ign\/agent-org>\nGH_DEBUG=\n--\n/);
  const lines = rig.lines();
  assert.deepEqual(lines.map((fields) => [fields[2], fields[10], fields[11]]), [["graphql?", "-", "-"], ["graphql?", "-", "-"]]);
});
