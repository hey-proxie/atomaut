/**
 * no-token: gh -- the wrapper is RUN here against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
 *
 * (#4898) A RATE LIMIT NEVER STOPS A SESSION: a rate-limit refusal of a WRITE is queued, not failed (the wrapper exits 75, the entry holds the call whole), while a read, a success and
 * any other failure are exactly what they were. Each claim has its positive control beside it.
 */

import { test } from "node:test";
import { inOneHour, host, GRAPHQL_REFUSAL, REST_REFUSAL, WRAPPER_TEXT } from "./wrapper-host-fixture.ts";
import { QUEUED_EXIT, readQueue, dueCalls, refusalKind, QUEUE_DIR, SECONDARY_REFUSAL, PRIMARY_REFUSAL } from "./retry-queue.ts";
import { parseLedger } from "./parse-ledger.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { oncePerInput } from "../lib/git/once-per-input.test.support.ts";
import assert from "node:assert/strict";

const SECONDARY_REFUSAL_REPLY = "gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)";
const NOT_A_RATE_LIMIT = ["gh: Could not resolve to a PullRequest with the number of 999. (HTTP 404)", "gh: Validation Failed (HTTP 422)", "exit status 1", ""];

/** One write refused for no rate limit, run once for the two tests that read it; the four replies take the same arm of `rate_limit_kind`, so one is run. */
const otherFailure = oncePerInput(() => {
  const other = host({ reply: NOT_A_RATE_LIMIT[0], status: 1 });
  const { status } = other.run({}, "", "issue", "comment", "12", "--body", "x");
  return { status, held: readQueue(other.queue).length, reached: other.calls().includes("ARGS<issue><comment><12>") };
});

test("#4898: a primary rate-limit refusal of a WRITE exits 75, says QUEUED, keeps the refusal text, and holds the call whole", () => {
  const reset = inOneHour();
  const rig = host({ reply: GRAPHQL_REFUSAL, status: 1, headers: `HTTP/2.0 403 Forbidden\nX-Ratelimit-Reset: ${reset}\n\n` });
  const result = rig.run({}, "", "issue", "comment", "12", "--body", "line one\nline two\n", "--repo", "a11ign/a11ign");
  assert.equal(result.status, QUEUED_EXIT);
  assert.match(result.stderr, /GraphQL: API rate limit already exceeded/, "the refusal itself is still printed, unchanged");
  assert.match(result.stderr, /QUEUED, NOT SENT/);
  assert.match(result.stderr, /do not repeat the command and do not ask a human/);
  const [call, ...rest] = readQueue(rig.queue);
  assert.equal(rest.length, 0);
  assert.deepEqual(call.argv, ["issue", "comment", "12", "--body", "line one\nline two\n", "--repo", "a11ign/a11ign"], "arguments round-trip, newlines and all");
  assert.equal(call.kind, "primary");
  assert.equal(call.resource, "graphql");
  assert.equal(call.resetAtS, reset + 5, "the reset is the probe's header, plus the margin");
  assert.equal(call.cwd, rig.root);
  assert.equal(call.workspace, "w9");
  assert.ok(dueCalls([call], (reset + 4) * 1000).length === 0 && dueCalls([call], (reset + 5) * 1000).length === 1, "due exactly at the reset");
  const ledger = parseLedger(readFileSync(join(rig.cfg, "gh-calls.tsv"), "utf8"));
  assert.deepEqual(ledger.map((entry) => entry.resource), ["graphql?", "queue"], "the real refusal is recorded as the call it was, then the queue event");
  assert.equal(ledger[0].status, 1);
});

test("#4898: POSITIVE CONTROLS -- the same write that succeeds, a refused READ, and a failure that is no rate limit are all left exactly as they were", () => {
  const ok = host({ status: 0 });
  assert.equal(ok.run({}, "", "issue", "comment", "12", "--body", "x").status, 0);
  assert.equal(readQueue(ok.queue).length, 0, "a success is not queued");
  assert.match(ok.calls(), /ARGS<issue><comment><12>/, "the stub ran: this is a real answer, not a wrapper that refuses everything");

  const read = host({ reply: GRAPHQL_REFUSAL, status: 1 });
  const readResult = read.run({}, "", "pr", "view", "12", "--json", "state");
  assert.equal(readResult.status, 1, "a refused READ passes through: its answer is wanted now");
  assert.doesNotMatch(readResult.stderr, /QUEUED/);
  assert.equal(readQueue(read.queue).length, 0);

  assert.deepEqual(otherFailure(), { status: 1, held: 0, reached: true }, `"${NOT_A_RATE_LIMIT[0]}" is a failure and stays one`);
});

/**
 * Runs the wrapper once against a refusing host, and reports the exit status and what it held.
 * @param commandArguments the arguments of the `gh` call
 * @param files the files to write beside the call, by name
 * @param stdin the text piped into the call
 */
function attempt(commandArguments: string[], files: Record<string, string>, stdin = "") {
  const rig = host({ reply: GRAPHQL_REFUSAL, status: 1, headers: `X-Ratelimit-Reset: ${inOneHour()}\n` });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(rig.root, name), text);
  const result = rig.run({}, stdin, "api", "graphql", ...commandArguments);
  return { status: result.status, held: readQueue(rig.queue), calls: rig.calls() };
}

test("#4898 (review): a GraphQL MUTATION in an input file is a write and is queued; a QUERY in one, beside it, is not", () => {
  const MUTATION = '{"query":"mutation($id:ID!){ resolveReviewThread(input:{threadId:$id}){ thread{ id } } }"}';
  const QUERY = '{"query":"query { viewer { login } }"}';
  const input = attempt(["--input", "mutation.json"], { "mutation.json": MUTATION });
  assert.equal(input.status, QUEUED_EXIT, "`--input mutation.json` is a write, which the argument list alone does not show");
  assert.notEqual(input.held[0].argv[3], "mutation.json", "and the file travels with the call, since the caller's copy may be gone");
  assert.equal(readFileSync(input.held[0].argv[3], "utf8"), MUTATION);
  assert.equal(attempt(["--input=mutation.json"], { "mutation.json": MUTATION }).status, QUEUED_EXIT);
  assert.equal(attempt(["-F", "query=@m.graphql"], { "m.graphql": "mutation { x }" }).status, QUEUED_EXIT, "a field read from a file");
  assert.equal(attempt(["--field=query=@m.graphql"], { "m.graphql": "mutation { x }" }).status, QUEUED_EXIT);
  assert.equal(attempt(["--input", "-"], {}, MUTATION).status, QUEUED_EXIT, "a body on stdin cannot be read first, so it is not shown to be a query");
  assert.equal(attempt(["--input", "absent.json"], {}).status, QUEUED_EXIT, "nor can one that is not there");
  assert.equal(attempt(["-f", "query=mutation { x }"], {}).status, QUEUED_EXIT, "CONTROL: the word in the arguments was always enough");

  const query = attempt(["--input", "query.json"], { "query.json": QUERY });
  assert.equal(query.status, 1, "CONTROL: a query in an input file is a read, passed through and not held");
  assert.equal(query.held.length, 0);
  assert.ok(query.calls.includes("ARGS<api><graphql><-i><--input><query.json>"), `the query reached the stub: ${query.calls}`);
});

test("#4898: the wrapper and `refusalKind` agree on every fixture -- one list of phrases in two languages cannot drift unseen", () => {
  const phrases = WRAPPER_TEXT.matchAll(/grep -qiE '([^']*(?:rate limit|HTTP 429)[^']*)' "\$1"/g).map((found) => found[1]).toArray();
  assert.deepEqual(phrases, [SECONDARY_REFUSAL.source, PRIMARY_REFUSAL.source].map((source) => source.replaceAll("(?:", "(")), "the script's two lists are the module's, secondary first");
  const fixtures = [GRAPHQL_REFUSAL, REST_REFUSAL, SECONDARY_REFUSAL_REPLY, "gh: HTTP 429: Too Many Requests", "You have triggered an abuse detection mechanism",
    "was submitted too quickly", ...NOT_A_RATE_LIMIT];
  const [secondary, primary] = phrases.map((phrase) => new RegExp(phrase, "i"));
  for (const reply of fixtures) assert.equal(secondary.test(reply) || primary.test(reply), refusalKind(reply) !== null, `the script's lists and refusalKind disagree on: ${reply}`);
  assert.equal(fixtures.filter((reply) => refusalKind(reply) !== null).length, 6, "POSITIVE CONTROL: six of the fixtures are refusals");
  assert.equal(otherFailure().status === QUEUED_EXIT, refusalKind(NOT_A_RATE_LIMIT[0]) !== null, "and the script, run, decides as `refusalKind` does");
  assert.equal(refusalKind(SECONDARY_REFUSAL_REPLY), "secondary");
  assert.equal(refusalKind(REST_REFUSAL), "primary");
});

test("#4898: a secondary limit waits the declared seconds; a probe that gives no header waits the hour; a body file and a stdin travel with the call", () => {
  const before = Math.floor(Date.now() / 1000);
  const secondary = host({ reply: SECONDARY_REFUSAL_REPLY, status: 1 });
  secondary.run({ A11Y_GH_QUEUE_SECONDARY_SECONDS: "300" }, "", "issue", "comment", "1", "--body", "x");
  const [secondaryEntry] = readQueue(secondary.queue);
  assert.equal(secondaryEntry.kind, "secondary");
  assert.ok(secondaryEntry.resetAtS >= before + 300 && secondaryEntry.resetAtS <= before + 310, `a secondary limit is the declared 300 s, read ${secondaryEntry.resetAtS - before}`);

  const blind = host({ reply: REST_REFUSAL, status: 1, headers: "" });
  blind.run({}, "", "issue", "comment", "1", "--body", "x");
  const [blindEntry] = readQueue(blind.queue);
  assert.equal(blindEntry.resource, "core");
  assert.ok(blindEntry.resetAtS >= before + 3600 && blindEntry.resetAtS <= before + 3610, "no usable header is the hour, the longest a primary pool waits");

  const body = host({ reply: GRAPHQL_REFUSAL, status: 1, headers: `X-Ratelimit-Reset: ${inOneHour()}\n` });
  const scratch = join(body.root, "body.md");
  writeFileSync(scratch, "the PR body");
  body.run({}, "piped stdin", "issue", "create", "--body-file", scratch, "--title", "t", "--body-file", "-");
  const [bodyEntry] = readQueue(body.queue);
  const copy = bodyEntry.argv[bodyEntry.argv.indexOf("--body-file") + 1];
  assert.notEqual(copy, scratch, "the argument names the queue's copy, since the caller's scratch file will be gone");
  assert.equal(readFileSync(copy, "utf8"), "the PR body");
  assert.equal(readFileSync(join(bodyEntry.dir, `${bodyEntry.id}.stdin`), "utf8"), "piped stdin");
});

test("#4898: a queue that cannot be written, `A11Y_GH_QUEUE=off` and the gate's own retry all leave the refusal as it was", () => {
  const blocked = host({ reply: GRAPHQL_REFUSAL, status: 1, headers: `X-Ratelimit-Reset: ${inOneHour()}\n` });
  writeFileSync(join(blocked.cfg, QUEUE_DIR), "a file where the directory should be");
  const result = blocked.run({}, "", "issue", "comment", "1", "--body", "x");
  assert.equal(result.status, 1, "the refusal's own status: nothing is claimed that is not true");
  assert.doesNotMatch(result.stderr, /QUEUED/);
  for (const environment of [{ A11Y_GH_QUEUE: "off" }, { A11Y_GH_QUEUE_RETRY: "1" }] as Record<string, string>[]) assertRefusalNotQueued(environment);
});

function assertRefusalNotQueued(environment: Record<string, string>) {
  const rig = host({ reply: GRAPHQL_REFUSAL, status: 1 });
  assert.equal(rig.run(environment, "", "issue", "comment", "1", "--body", "x").status, 1);
  assert.equal(readQueue(rig.queue).length, 0);
}
