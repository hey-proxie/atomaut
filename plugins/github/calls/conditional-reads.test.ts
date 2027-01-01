import assert from "node:assert/strict";
import { test } from "node:test";

import { GhFailureError } from "../gh.ts";
import type { AsyncGh } from "../index.types.ts";
import { conditionalReads, parseReply } from "./conditional-reads.ts";

const PATH = "repos/a/b/actions/runs?branch=x&per_page=100&page=1";

const reply = (status: string, headers: string[], body: string) => `HTTP/2.0 ${status}\r\n${headers.join("\r\n")}\r\n\r\n${body}`;

/**
 * A GitHub that holds `body` under `etag`, answers a request carrying that ETag with a 304 as `gh` does (exit 1, the status on stdout), and records each call.
 */
function github() {
  const calls: string[][] = [];
  const state = { etag: "\"v1\"", body: "{\"runs\":1}" };
  const gh: AsyncGh = async (arguments_) => {
    calls.push([...arguments_]);
    const sent = arguments_.find((argument) => argument.startsWith("If-None-Match: "))?.slice("If-None-Match: ".length);
    if (sent === state.etag) throw new GhFailureError(arguments_, { status: 1, stdout: reply("304 Not Modified", [`Etag: ${state.etag}`], ""), stderr: "gh: HTTP 304\n" });
    return reply("200 OK", [`Etag: ${state.etag}`, "Content-Type: application/json"], state.body);
  };
  return { gh, calls, state };
}

test("the first read asks for the body with -i, a repeat sends the ETag it was given and is answered from the body kept on a 304", async () => {
  const { gh, calls } = github();
  let unchanged = 0;
  const read = conditionalReads(gh, { notModified: () => { unchanged += 1; } });
  assert.equal(await read(["api", PATH]), "{\"runs\":1}");
  assert.equal(await read(["api", PATH]), "{\"runs\":1}", "the 304's answer is the body kept");
  assert.deepEqual(calls, [["api", "-i", PATH], ["api", "-H", "If-None-Match: \"v1\"", "-i", PATH]]);
  assert.equal(unchanged, 1);
});

test("a body that changed is read again and its new ETag is the one sent next", async () => {
  const { gh, calls, state } = github();
  const read = conditionalReads(gh);
  await read(["api", PATH]);
  state.etag = "\"v2\"";
  state.body = "{\"runs\":2}";
  assert.equal(await read(["api", PATH]), "{\"runs\":2}", "GitHub answered 200 to an ETag it no longer holds");
  assert.equal(await read(["api", PATH]), "{\"runs\":2}");
  assert.equal(calls[2].includes("If-None-Match: \"v2\""), true);
});

test("each path, and each set of headers, keeps its own ETag", async () => {
  const { gh, calls } = github();
  const read = conditionalReads(gh);
  await read(["api", PATH]);
  await read(["api", "repos/a/b/other"]);
  await read(["api", "-H", "Accept: application/vnd.github.v3.diff", PATH]);
  assert.deepEqual(calls.map((arguments_) => arguments_.some((argument) => argument.startsWith("If-None-Match"))), [false, false, false]);
});

test("a call that is more than a GET of a path is passed on as it was: a jq, a pagination, a method, a field, a graphql query", async () => {
  const seen: string[][] = [];
  const read = conditionalReads(async (arguments_) => { seen.push([...arguments_]); return "{}"; });
  const calls = [["api", "--paginate", PATH], ["api", PATH, "--jq", ".x"], ["api", "-X", "POST", PATH, "-f", "a=b"], ["api", "graphql", "-f", "query=q"], ["pr", "view", "3"]];
  for (const arguments_ of calls) await read(arguments_);
  assert.deepEqual(seen, calls);
});

const refused: AsyncGh = async (arguments_) => { throw new GhFailureError(arguments_, { status: 1, stdout: reply("404 Not Found", [], ""), stderr: "gh: Not Found (HTTP 404)\n" }); };
const strange: AsyncGh = async (arguments_) => { throw new GhFailureError(arguments_, { status: 1, stdout: reply("304 Not Modified", [], ""), stderr: "gh: HTTP 304\n" }); };

test("a failure that is not a 304 is the failure it was, and so is a 304 for a read no ETag was kept for", async () => {
  await assert.rejects(() => conditionalReads(refused)(["api", PATH]), /HTTP 404/);
  await assert.rejects(() => conditionalReads(strange)(["api", PATH]), /HTTP 304/);
});

test("an answer that prints no status line is read again as the call was written", async () => {
  const calls: string[][] = [];
  const read = conditionalReads(async (arguments_) => { calls.push([...arguments_]); return arguments_.includes("-i") ? "[]" : "{\"plain\":true}"; });
  assert.equal(await read(["api", PATH]), "{\"plain\":true}");
  assert.deepEqual(calls, [["api", "-i", PATH], ["api", PATH]]);
});

test("the reply is read: its status, its ETag whatever its case, and its body whole, blank lines in it included", async () => {
  assert.deepEqual(parseReply("HTTP/2.0 200 OK\r\netag: W/\"abc\"\r\n\r\n{\"a\":1}\n\n{\"b\":2}"), { status: 200, etag: "W/\"abc\"", body: "{\"a\":1}\n\n{\"b\":2}" });
  assert.equal(parseReply("not a reply"), null);
});

test("HEY-690: a reader that asks more paths in turn than it keeps is never answered from a kept body, and one with room for them is", async () => {
  const paths = ["repos/a/b/one", "repos/a/b/two"];
  const isAskedWithEtag = async (most: number): Promise<boolean> => {
    const { gh, calls } = github();
    const read = conditionalReads(gh, undefined, most);
    for (const path of [...paths, ...paths]) await read(["api", path]);
    return calls.some((arguments_) => arguments_.includes("-H"));
  };
  assert.equal(await isAskedWithEtag(1), false);
  assert.equal(await isAskedWithEtag(2), true);
});
