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

const SHORT = 64 * 1024;
const LONGER: readonly number[] = [128 * 1024, 256 * 1024];
/** Four times the length takes about 4 times as long where the time is linear, and 16 where it is quadratic. */
const MOST_TIMES = 8;
/** The CPU clock is coarse, so a call is repeated until a sample is this long. */
const SAMPLE_MICROSECONDS = 20_000;
const SAMPLES = 3;
/** A shared CI machine now and then makes one reading of a linear pattern look slow, so a pattern fails only when each of this many readings is over the limit. A quadratic one is over it every time. */
const READINGS = 5;

/** How many times as long `regex` takes on the `long` line made from `start` as on the `short` one: the first reading under {@link MOST_TIMES}, else the least of {@link READINGS}. */
function growthOf(regex: RegExp, start: Start, { short, long }: Lengths): number {
  let least = Infinity;
  for (let reading = 0; reading < READINGS && least >= MOST_TIMES; reading += 1) least = Math.min(least, timeOf(regex, start, long) / timeOf(regex, start, short));
  return least;
}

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

test("POSITIVE CONTROL: a pattern that reads the rest of the line again from every start is over the limit in every reading", () => {
  const times = growthOf(/a+b/gm, ["", "a"], { short: 4 * 1024, long: 16 * 1024 });
  assert.ok(times >= MOST_TIMES, `4 times the length took ${times.toFixed(1)} times as long`);
});

for (const { name, regex, ignoreCase } of secretPatterns()) {
  test(`HEY-598: ${name} takes time in line with the length of a line of its repeated start`, () => {
    const compiled = new RegExp(regex, ignoreCase ? "gim" : "gm");
    const starts = STARTS[name] ?? [];
    for (const start of starts) {
      for (const length of LONGER) {
        const times = growthOf(compiled, start, { short: SHORT, long: length });
        assert.ok(times < MOST_TIMES, `${JSON.stringify(start)}: ${length} characters took ${times.toFixed(1)} times as long as ${SHORT}`);
      }
    }
  });
}
