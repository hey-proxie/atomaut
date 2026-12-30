import assert from "node:assert/strict";
import { test } from "node:test";

import { hasSecretIn } from "./read-door/hidden.ts";
import { firstSecretStart, hasSecret, secretLines, withoutSecretLines, withSecretsReplaced } from "./secret-text.ts";
import { KEY_BLOCKS, KEY_BODY, lineWith, MADE_UP_SECRETS, MADE_UP_VALUE, NAMED_SECRET_LINES, ORDINARY_LINES, SHORT_BODY_LINE } from "./secrets.test.support.ts";

const replaced = (text: string): string => withSecretsReplaced(text, ({ kept }) => `${kept}<hidden>`);

/** Every key block of the table, with a short unpadded last line in its body, over several lines and in one. */
const WHOLE_BLOCKS = KEY_BLOCKS.flatMap((block) => {
  const lines = [...block.slice(0, -1), SHORT_BODY_LINE, block.at(-1) ?? ""];
  return [{ lines }, { lines: [lines.join(" ")] }];
});

function assertHidden(line: string): void {
  assert.ok(hasSecret(line), line);
  assert.ok(!replaced(line).includes(MADE_UP_VALUE.slice(0, 5)), replaced(line));
}

function assertReadable(line: string): void {
  assert.equal(hasSecret(line), false, line);
  assert.equal(replaced(line), line);
  assert.equal(firstSecretStart(line), null, line);
}

function assertOneThing(lines: readonly string[]): void {
  const text = ["before", ...lines, "after"].join("\n");
  assert.deepEqual(withoutSecretLines(text), { text: "before\nafter", left: lines.length }, text);
  assert.equal(replaced(text), "before\n<hidden>\nafter", text);
}

test("every line of the table that names a secret is one, and none of its value is left", () => {
  for (const line of NAMED_SECRET_LINES) assertHidden(line);
});

test("every line of the table that must stay readable is left as it is", () => {
  for (const line of ORDINARY_LINES) assertReadable(line);
  assert.equal(replaced(ORDINARY_LINES.join("\n")), ORDINARY_LINES.join("\n"));
});

test("a key block of each kind is one thing, from its BEGIN line to its END line, over several lines and in one", () => {
  for (const { lines } of WHOLE_BLOCKS) assertOneThing(lines);
});

test("a key block with no END runs to the end of the text, and an END with no BEGIN is itself one", () => {
  const [begin, ...rest] = [KEY_BLOCKS[0]?.[0] ?? "", SHORT_BODY_LINE, "after"];
  assert.equal(replaced(["before", begin, ...rest].join("\n")), "before\n<hidden>");
  assert.deepEqual(secretLines(["before", begin, ...rest]), [false, true, true, true]);
  const end = KEY_BLOCKS[0]?.at(-1) ?? "";
  assert.equal(replaced(`before\n${end}\nafter`), "before\n<hidden>\nafter");
  assert.deepEqual(secretLines(["before", end, "after"]), [false, true, false]);
});

test("a line that ends one block and begins the next leaves the block open", () => {
  const [begin, end] = [KEY_BLOCKS[0]?.[0] ?? "", KEY_BLOCKS[0]?.at(-1) ?? ""];
  assert.deepEqual(secretLines([begin, `${end} ${begin}`, SHORT_BODY_LINE, end, "after"]), [true, true, true, true, false]);
});

test("each line of a printed key with no BEGIN is a secret, the short padded one and the checksum too", () => {
  for (const line of KEY_BODY) assert.ok(hasSecret(line), line);
  assert.equal(replaced(`\n\n${KEY_BODY.join("\n")}\n\nafter`), "\n\n<hidden>\n<hidden>\n<hidden>\n<hidden>\n\nafter");
});

test("a replaced secret keeps its name, and a URL keeps what follows the password", () => {
  assert.equal(replaced(`DB_PWD=${MADE_UP_VALUE} then`), "DB_PWD=<hidden> then");
  assert.equal(replaced(["postgres://user", ":hunter2@db.example/x"].join("")), "postgres://<hidden>@db.example/x");
});

test("secrets that overlap are replaced once, to the end of the longer one, and the first starts where its name ends", () => {
  const token = ["ghp", "a1".repeat(20)].join("_");
  assert.equal(replaced(`GH_TOKEN=${token}.tail end`), "GH_TOKEN=<hidden> end");
  assert.equal(firstSecretStart(`x GH_TOKEN=${token}`), "x GH_TOKEN=".length);
  assert.equal(firstSecretStart(`${token} and DB_PWD=${MADE_UP_VALUE}`), 0);
});

test("a name that follows a blank is kept whole, and no character of its value is", () => {
  assert.equal(replaced("- KEY=Qwertyui9"), "- KEY=<hidden>");
  assert.equal(replaced(`x\n  KEY: ${MADE_UP_VALUE}`), "x\n  KEY: <hidden>");
  assert.equal(firstSecretStart("- KEY=Qwertyui9"), "- KEY=".length);
});

test("a name of many words on a long line is judged in the time of a log line", () => {
  const started = performance.now();
  for (const word of ["KEY_", "A_", "a-", "_PASS"]) assert.equal(hasSecret(word.repeat(2000)), false, word);
  assert.ok(performance.now() - started < 2000, "a pattern that backtracks takes many seconds here");
});

test("a secret named on one line does not take the next line's first word", () => {
  assert.equal(replaced("missing env MY_SECRET\n1234567890 tests ran"), "missing env MY_SECRET\n1234567890 tests ran");
});

test("two secrets that only touch are replaced one by one", () => {
  const [begin, end] = [KEY_BLOCKS[0]?.[0] ?? "", KEY_BLOCKS[0]?.at(-1) ?? ""];
  assert.equal(replaced(`${end}${begin}`), "<hidden><hidden>");
});

/** About 256 KB of words that are no secret. */
const WORDS = "an ordinary word ".repeat(15_000);
const JWT = MADE_UP_SECRETS["json-web-token"] ?? "";
const TOKEN = MADE_UP_SECRETS["github-token"] ?? "";

/** Each long text with the `secret` made for the pattern `name` holds one, and shows none of it once replaced. */
function assertFoundAnywhere(name: string, secret: string): void {
  for (const [at, text] of longTexts(name, secret).entries()) assertFound(text, secret, `${name} ${at}`);
}

/** Texts of about 256 KB with `secret`, made for the pattern `name`, at the start, the middle and the end: inside one line, or as a line of its own for a key's body. */
function longTexts(name: string, secret: string): string[] {
  const isWholeLine = lineWith(name, secret) === secret;
  const between = isWholeLine ? "\n" : " ";
  const words = isWholeLine ? `${"an ordinary line\n".repeat(7000)}an ordinary line` : WORDS;
  return [[secret, words], [words, secret, words], [words, secret]].map((parts) => parts.join(between));
}

function assertFound(text: string, secret: string, where: string): void {
  assert.ok(hasSecretIn([text]), where);
  assert.ok(!replaced(text).includes(secret), where);
}

test("HEY-598: a secret of each pattern at the start, the middle and the end of a long text is found and replaced", () => {
  for (const [name, secret] of Object.entries(MADE_UP_SECRETS)) assertFoundAnywhere(name, secret);
});

test("HEY-598: a token written after other token characters is hidden, and no part of it or of what came before is shown", () => {
  for (const before of ["abc", "eyJ-makes-no-token_", "eye", "eyeyJ", TOKEN]) assert.equal(replaced(`x ${before}${JWT} y`), "x <hidden> y", before);
});

function assertHiddenWhole(line: string, value: string): void {
  assert.ok(hasSecret(line), line);
  assert.ok(!replaced(line).includes(value.slice(0, 8)), line);
}

test("HEY-598: a cookie with a name of 255, 256 or 300 characters is hidden, and so are 256 characters with no = after cookie:", () => {
  const value = MADE_UP_VALUE.repeat(2);
  for (const length of [255, 256, 300]) assertHiddenWhole(`Cookie: ${"n".repeat(length)}=${value}`, value);
  assert.equal(replaced(`Cookie: ${"v".repeat(256)} then\nafter`), "<hidden>");
  assert.equal(hasSecret(`Cookie: ${"v".repeat(255)} then`), false);
});

test("HEY-598: an empty line is no secret by itself, and is hidden inside a key block", () => {
  const [begin, end] = [KEY_BLOCKS[0]?.[0] ?? "", KEY_BLOCKS[0]?.at(-1) ?? ""];
  assert.equal(hasSecret(""), false);
  assert.deepEqual(secretLines(["", begin, "", end, ""]), [false, true, true, true, false]);
});

test("HEY-598: a cookie header that follows one with a very long name is not passed over, so its value is not shown", () => {
  const long = `cookie:${"x".repeat(256)}`;
  const value = `sid=${MADE_UP_VALUE}`, second = `cookie: ${"y".repeat(300)}`;
  for (const before of [`${long}cookie: `, `${long},cookie: `, `${long}cookie:\n`, `${long}${second}cookie:\n`, `${long} ${second}`]) assertHiddenWhole(`${before}${value}`, MADE_UP_VALUE);
});

/** Runs of 16 MB with no break: on each, a pattern of the list overflows the stack of the regular expression engine. */
const UNJUDGEABLE = ["ex", "a"].map((unit) => unit.repeat((16 * 1024 * 1024) / unit.length));

function assertHiddenUnjudged(text: string): void {
  assert.equal(hasSecret(text), true);
  assert.equal(replaced(text), "<hidden>");
  assert.equal(firstSecretStart(text), 0);
  assert.deepEqual(withoutSecretLines(`before\n${text}`), { text: "before", left: 1 });
}

test("HEY-598: a text too long for a pattern to be run on is hidden whole, and nothing throws", () => {
  for (const text of UNJUDGEABLE) assertHiddenUnjudged(text);
});
