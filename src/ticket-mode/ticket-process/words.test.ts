// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions; no program is started
/** HEY-387: how an exit of 0 is said, with the last line on stderr */
import assert from "node:assert/strict";
import { test } from "node:test";
import { LastLine } from "./stderr-line.ts";
import { cleanExitDetail } from "./words.ts";

/** The detail of an exit of 0 after `chunks` on stderr, with `secrets` as the values `--env` named. */
function detailOf(chunks: readonly (string | Buffer)[], secrets: readonly string[] = []): string {
  const last = new LastLine();
  for (const chunk of chunks) last.take(Buffer.from(chunk));
  return cleanExitDetail(last.line, secrets);
}

const ESCAPE = "\u{1B}";

test("HEY-387: an exit of 0 with nothing on stderr stays `exit 0`", () => {
  assert.equal(detailOf([]), "exit 0");
  assert.equal(detailOf(["\n  \n"]), "exit 0");
});

test("HEY-387: the last line that says something is kept, though it arrives in two chunks or splits a character", () => {
  assert.equal(detailOf(["first\nFailed to conn", "ect\n\n"]), 'exit 0, last line on stderr: "Failed to connect"');
  const bytes = Buffer.from("né\n");
  assert.equal(detailOf([bytes.subarray(0, 2), bytes.subarray(2)]), 'exit 0, last line on stderr: "né"');
  assert.equal(detailOf(["done\nstill open"]), 'exit 0, last line on stderr: "still open"');
});

test("HEY-387: a control character is taken out and a long line is cut", () => {
  assert.equal(detailOf([`a${ESCAPE}b\n`]), 'exit 0, last line on stderr: "a b"');
  assert.equal(detailOf(["no ".repeat(5_000)]), `exit 0, last line on stderr: "${"no ".repeat(5_000).slice(0, 200)}"`);
});

test("HEY-387: a token-shaped string and the value of a named variable are not recorded", () => {
  assert.equal(detailOf([`bad ghp_${"a".repeat(36)}\n`]), 'exit 0, last line on stderr: "bad <redacted>"');
  assert.equal(detailOf(["login hunter2-long failed, code 1\n"], ["hunter2-long", "1"]), 'exit 0, last line on stderr: "login <redacted> failed, code 1"');
});

test("HEY-387: a short bearer token after `Authorization:` is not recorded", () => {
  assert.equal(detailOf(["Authorization: Bearer abcdefgh12345\n"]), 'exit 0, last line on stderr: "Authorization: Bearer <redacted>"');
});

test("HEY-387: a named value inside another, or one of several lines, leaves no part of itself", () => {
  const url = "postgres://admin:pass-word-9@db";
  assert.equal(detailOf([`cannot reach ${url}\n`], ["pass-word-9", url]), 'exit 0, last line on stderr: "cannot reach <redacted>"');
  assert.equal(detailOf(["read MIIEvQIBADAN\n"], ["-----BEGIN KEY-----\nMIIEvQIBADAN\n-----END KEY-----"]), 'exit 0, last line on stderr: "read <redacted>"');
});

test("HEY-387: a token that the kept part of a long line cuts is left out", () => {
  assert.equal(detailOf([`${"x".repeat(4_080)} ghp_${"a".repeat(36)}\n`]), 'exit 0, last line on stderr: "<redacted>"');
});
