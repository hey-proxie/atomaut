/**
 * HEY-598: every pattern of the list takes time in line with the length of a line. Each is run on long lines made of its own repeated start, where a pattern that backtracks reads the rest of the line again from
 * every start. The test compares the CPU time of two lengths, so that the host's speed does not matter.
 * @module
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { secretPatterns } from "./journal.ts";
import type { Lengths, Run, Start } from "./secret-time.types.ts";

const repeats = (...units: readonly string[]): Start[] => units.map((unit) => ["", unit]);

const STARTS: Readonly<Record<string, readonly Start[]>> = {
  "linear-token": repeats("lin_api_"),
  "github-token": repeats("ghp_", "github_pat_"),
  "anthropic-or-openai-key": repeats("sk-"),
  "slack-token": repeats("xoxb-"),
  "slack-webhook": repeats("hooks.slack.com/services/"),
  "aws-access-key": repeats("AKIA"),
  "telegram-token": repeats("1", "12345678:"),
  "json-web-token": repeats("eyJaaaaa-", "eyJ", "eyeyJ"),
  "authorization-header": repeats("authorization:", "authorization: bearer "),
  "bearer-token": repeats("bearer ", "basic "),
  "private-key": repeats("-----BEGIN "),
  "gitlab-token": repeats("glpat-"),
  "google-api-key": repeats("AIza"),
  "stripe-key": repeats("sk_live_"),
  "npm-token": repeats("npm_"),
  "password-in-url": repeats("://a:"),
  "named-secret": [["password:", " "], ...repeats("password:", "token=")],
  "secret-option": repeats("--token "),
  "cookie": [...repeats("cookie:", "cookie:a", `${"cookie:".repeat(36)} `), [`cookie:${"x".repeat(256)}`, "cookie: "], [`cookie:${"x".repeat(256)}`, " cookie:\n"]],
  "key-body-line": repeats("\r", "\n", " "),
  "named-setting": repeats("KEY_", "_PASS"),
  "assigned-secret": repeats("a_key_", "pwd="),
  "named-setting-then-blank": repeats("A_KEY_", "KEY_"),
  "key-last-line": repeats("\r", "\n", " "),
};

const LENGTHS: Lengths = { short: 16 * 1024, long: 256 * 1024 };
/**
 * Sixteen times the length takes about 16 times as long where the time is linear, and 256 where it is quadratic. The limit is as far from the one as from the other: a CI machine that runs other tests beside this one
 * slows it to about half its speed for a while, and its CPU time counts that.
 */
const MOST_TIMES = 64;
/** The CPU clock is coarse, so a call is repeated until a sample is this long. */
const SAMPLE_MICROSECONDS = 20_000;
const SAMPLES = 3;

/** How many times as long `regex` takes on a line of `long` characters made from `start` as on one of `short`. */
const growthOf = (regex: RegExp, start: Start, { short, long }: Lengths): number => timeOf(regex, start, long) / timeOf(regex, start, short);

/** The time to find every match of `regex` in a line of `length` characters that begins with the start's `prefix` and goes on with its `repeated` text. */
function timeOf(regex: RegExp, [prefix, repeated]: Start, length: number): number {
  const line = `${prefix}${repeated.repeat(Math.ceil(length / repeated.length))}`.slice(0, length);
  return cpuTimeOf(() => void line.matchAll(regex).toArray());
}

/** The least CPU time one call of `run` takes, of a few samples. */
function cpuTimeOf(run: Run): number {
  let times = 1;
  while (microsecondsOf(run, times) < SAMPLE_MICROSECONDS) times *= 2;
  return Math.min(...Array.from({ length: SAMPLES }, () => microsecondsOf(run, times))) / times;
}

function microsecondsOf(run: Run, times: number): number {
  const before = process.threadCpuUsage();
  for (let at = 0; at < times; at += 1) run();
  const { user, system } = process.threadCpuUsage(before);
  return user + system;
}

const inOrder = (names: readonly string[]): string[] => names.toSorted((one, two) => one.localeCompare(two));

test("HEY-598: every pattern of the list has a repeated start here", () => {
  assert.deepEqual(inOrder(Object.keys(STARTS)), inOrder(secretPatterns().map(({ name }) => name)));
});

test("POSITIVE CONTROL: a pattern that reads the rest of the line again from every start is over the limit", () => {
  const times = growthOf(/a+b/gm, ["", "a"], { short: 1024, long: 16 * 1024 });
  assert.ok(times >= MOST_TIMES, `16 times the length took ${times.toFixed(1)} times as long`);
});

for (const { name, regex, ignoreCase } of secretPatterns()) {
  test(`HEY-598: ${name} takes time in line with the length of a line of its repeated start`, () => {
    const compiled = new RegExp(regex, ignoreCase ? "gim" : "gm");
    const starts = STARTS[name] ?? [];
    for (const start of starts) {
      const times = growthOf(compiled, start, LENGTHS);
      assert.ok(times < MOST_TIMES, `${JSON.stringify(start)}: ${LENGTHS.long} characters took ${times.toFixed(1)} times as long as ${LENGTHS.short}`);
    }
  });
}
