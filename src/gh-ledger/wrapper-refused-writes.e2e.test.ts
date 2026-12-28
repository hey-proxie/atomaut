/**
 * A WRITE GITHUB REFUSES FOR A RATE LIMIT FAILS PLAINLY: `gh`'s own words and exit status, then one line that says the write was not sent and when to run it again.
 * Nothing is kept to be sent later. A read, a success and any other failure are exactly what they were.
 */

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { GRAPHQL_REFUSAL, host, inOneHour, REST_REFUSAL } from "./wrapper-host-fixture.ts";

const SECONDARY_REFUSAL_REPLY = "gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)";
const COMMENT = ["issue", "comment", "12", "--body", "x"];
const NOT_SENT = /NOT SENT: GitHub refused this call for a (primary|secondary) rate limit and it changed nothing\. Run the same command again after (\d\d:\d\d:\d\d)Z\./;

/** The wall-clock time `seconds` after the epoch, as the wrapper prints it. */
const clock = (seconds: number): string => new Date(seconds * 1000).toISOString().slice(11, 19);

/** The seconds into the day of `time`, written `HH:MM:SS`. */
const secondsOf = (time: string): number => time.split(":").reduce((total, part) => total * 60 + Number(part), 0);

/**
 * The kind of refusal the wrapper's line names, and how long it says to wait, in seconds from now (read across midnight).
 * @param stderr what the wrapper printed
 */
function refusalIn(stderr: string) {
  const [, kind, at] = NOT_SENT.exec(stderr) ?? [];
  const day = 86_400;
  return { kind, wait: (secondsOf(at) - secondsOf(clock(Date.now() / 1000)) + day) % day };
}

test("a refused write keeps gh's words and exit status, says when to run it again, and keeps nothing to send later", () => {
  const reset = inOneHour();
  const rig = host({ reply: GRAPHQL_REFUSAL, status: 1, headers: `HTTP/2.0 403 Forbidden\nX-Ratelimit-Reset: ${reset}\n\n` });
  const result = rig.run({}, "", ...COMMENT);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /GraphQL: API rate limit already exceeded/);
  assert.match(result.stderr, new RegExp(`primary rate limit .* again after ${clock(reset + 5)}Z`), "the reset is the probe's header, plus the margin");
  assert.equal(existsSync(join(rig.cfg, "refused-queue")), false);
});

test("POSITIVE CONTROLS: a write that succeeds, a refused read and a failure that is no rate limit say nothing more", () => {
  const ok = host({ status: 0 });
  const written = ok.run({}, "", ...COMMENT);
  assert.equal(written.status, 0);
  assert.equal(written.stderr.trim(), "");
  assert.match(ok.calls(), /ARGS<issue><comment><12>/, "the stub ran");
  const read = host({ reply: GRAPHQL_REFUSAL, status: 1 }).run({}, "", "pr", "view", "12", "--json", "state");
  assert.equal(read.status, 1);
  assert.doesNotMatch(read.stderr, NOT_SENT);
  const other = host({ reply: "gh: Validation Failed (HTTP 422)", status: 1 }).run({}, "", ...COMMENT);
  assert.equal(other.status, 1);
  assert.equal(other.stderr, "gh: Validation Failed (HTTP 422)\n");
});

test("a body piped to a write reaches gh", () => {
  const rig = host({ status: 0 });
  rig.run({}, "piped stdin", "issue", "create", "--title", "t", "--body-file", "-");
  assert.match(rig.calls(), /IN piped stdin/);
});

/**
 * Whether the wrapper took `gh api graphql` with these arguments for a write, which it says only of a refused one.
 * @param commandArguments the arguments after `api graphql`
 * @param files the files to write beside the call, by name
 * @param stdin the text piped into the call
 */
function isTakenForWrite(commandArguments: string[], files: Record<string, string>, stdin = ""): boolean {
  const rig = host({ reply: GRAPHQL_REFUSAL, status: 1, headers: `X-Ratelimit-Reset: ${inOneHour()}\n` });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(rig.root, name), text);
  return NOT_SENT.test(rig.run({}, stdin, "api", "graphql", ...commandArguments).stderr);
}

test("a GraphQL MUTATION in an input file is a write; a QUERY in one, beside it, is not", () => {
  const MUTATION = '{"query":"mutation($id:ID!){ resolveReviewThread(input:{threadId:$id}){ thread{ id } } }"}';
  const QUERY = '{"query":"query { viewer { login } }"}';
  assert.ok(isTakenForWrite(["--input", "mutation.json"], { "mutation.json": MUTATION }), "the argument list alone does not show it");
  assert.ok(isTakenForWrite(["--input=mutation.json"], { "mutation.json": MUTATION }));
  assert.ok(isTakenForWrite(["-F", "query=@m.graphql"], { "m.graphql": "mutation { x }" }), "a field read from a file");
  assert.ok(isTakenForWrite(["--field=query=@m.graphql"], { "m.graphql": "mutation { x }" }));
  assert.ok(isTakenForWrite(["--input", "-"], {}, MUTATION), "a body on stdin cannot be read first, so it is not shown to be a query");
  assert.ok(isTakenForWrite(["--input", "absent.json"], {}), "nor can one that is not there");
  assert.ok(isTakenForWrite(["-f", "query=mutation { x }"], {}), "CONTROL: the word in the arguments was always enough");
  assert.equal(isTakenForWrite(["--input", "query.json"], { "query.json": QUERY }), false, "CONTROL: a query in an input file is a read");
});

test("every wording GitHub refuses with is recognised, a secondary limit waits the declared seconds, and an unknown reset waits the hour", () => {
  for (const reply of ["gh: HTTP 429: Too Many Requests", "You have triggered an abuse detection mechanism", "was submitted too quickly"]) {
    assert.match(host({ reply, status: 1 }).run({}, "", ...COMMENT).stderr, NOT_SENT, reply);
  }
  const secondary = refusalIn(host({ reply: SECONDARY_REFUSAL_REPLY, status: 1 }).run({ A11Y_GH_SECONDARY_WAIT_SECONDS: "300" }, "", ...COMMENT).stderr);
  assert.equal(secondary.kind, "secondary");
  assert.ok(secondary.wait >= 290 && secondary.wait <= 301, `read ${secondary.wait}`);
  const blind = refusalIn(host({ reply: REST_REFUSAL, status: 1, headers: "" }).run({}, "", ...COMMENT).stderr);
  assert.equal(blind.kind, "primary");
  assert.ok(blind.wait >= 3590 && blind.wait <= 3601, `read ${blind.wait}`);
});

test("`A11Y_GH_QUEUE=off`, which a call that never ends sets to be heard as it runs, leaves the refusal as it was", () => {
  const result = host({ reply: GRAPHQL_REFUSAL, status: 1 }).run({ A11Y_GH_QUEUE: "off" }, "", ...COMMENT);
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stderr, NOT_SENT);
});
