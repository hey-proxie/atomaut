/** HEY-434: the commands known to run one process at a time are read through their wrappers, and anything in doubt is unknown */
import assert from "node:assert/strict";
import { test } from "node:test";

import { oneProcessCommand, pastTimingWrappers } from "./one-process.ts";

/** Assert that each of the command lines of `lines`, split at its spaces, is read as `named`. */
function assertReadAs(named: string | null, lines: readonly string[]): void {
  for (const line of lines) assert.equal(oneProcessCommand(line.split(" ")), named, line);
}

test("HEY-434: python -m unittest, behind the interpreter's options, under any of its names", () => {
  assertReadAs("python3 -m unittest", ["python3 -m unittest", "python3 -m unittest discover -s tests", "python3 -u -B -W error -X dev -m unittest", "/usr/bin/python3 -m unittest"]);
  assertReadAs("python -m unittest", ["python -m unittest"]);
  assertReadAs("python3.12 -m unittest", ["python3.12 -m unittest"]);
  assertReadAs(null, ["python3 script.py -m unittest", "python3 -m pytest", "python3 -m pytest -m unittest", "python2 -m unittest", "python3 -c x -m unittest", "python3"]);
});

test("HEY-434: node --test held to one test file at a time", () => {
  assertReadAs("node --test --test-concurrency=1", [
    "node --test --test-concurrency=1", "node --test --test-concurrency 1 a.test.ts", "node --import ./setup.ts --test --test-concurrency=1 a.test.ts",
    "node -r ./setup.cjs --env-file .env --test-reporter spec --test-concurrency=1 --test a.test.ts",
  ]);
  assertReadAs(null, [
    "node --test", "node --test-concurrency=1 a.ts", "node --test --test-concurrency=4", "node --test --test-concurrency=1 --test-concurrency=4",
    "node run.mjs --test --test-concurrency=1", "node --test --test-concurrency=1 --test-timeout 60000 --test-concurrency=8 a.test.ts",
    "node --test --test-concurrency=1 --test-timeout 60000 --test-concurrency 8", "node -- --test --test-concurrency=1",
  ]);
});

test("HEY-434: pnpm install, under either name and behind the options that name where", () => {
  assertReadAs("pnpm install", ["pnpm install", "pnpm i", "pnpm install --frozen-lockfile", "pnpm --dir ui install", "pnpm -C ui i", "pnpm --filter web -F api install", "pnpm --dir=ui install", "pnpm --filter=web i"]);
  assertReadAs(null, ["pnpm run build", "pnpm test", "pnpm add left-pad", "pnpm --dir install test", "pnpm"]);
  assertReadAs(null, ["pnpm -r install", "pnpm --recursive i", "pnpm --frozen-lockfile install", "pnpm --dir ui -r install"]);
});

test("HEY-434: tsc, by its base name, with any arguments", () => {
  assertReadAs("tsc", ["tsc", "tsc --noEmit -p .", "node_modules/.bin/tsc -b"]);
  assertReadAs(null, ["tsc-watch", "npm run typecheck"]);
});

test("HEY-434: timeout is read through, with its options", () => {
  assertReadAs("tsc", ["timeout 900 tsc", "timeout -s KILL -k 10 15m tsc", "timeout --signal=KILL --kill-after=5 --foreground --preserve-status -v 900 tsc"]);
  assertReadAs(null, ["timeout tsc", "timeout 900", "timeout --unknown 900 tsc"]);
});

test("HEY-434: nice is read through, in each way it takes its adjustment", () => {
  assertReadAs("tsc", ["nice tsc", "nice -n 15 tsc", "nice -15 tsc", "nice --adjustment=15 tsc"]);
  assertReadAs(null, ["nice --help tsc"]);
});

test("HEY-434: ionice is read through", () => {
  assertReadAs("tsc", ["ionice -c 3 tsc", "ionice -c 2 -n 7 tsc", "ionice -c3 -n7 tsc"]);
  assertReadAs(null, ["ionice -p 12 tsc"]);
});

test("HEY-434: env is read through its options and assignments, and env -S is unknown", () => {
  assertReadAs("tsc", ["env A=b tsc", "env -i -u HOME -C ui A=b B= tsc", "/usr/bin/env tsc"]);
  assertReadAs(null, ["env -S tsc", "env A=b", "env --unknown tsc"]);
});

test("HEY-434: nohup, npx and pnpm exec are read through, with no options", () => {
  assertReadAs("tsc", ["nohup tsc", "npx tsc --noEmit", "pnpm exec tsc"]);
  assertReadAs(null, ["nohup --help tsc", "npx -y tsc", "pnpm exec -r tsc"]);
});

test("HEY-434: wrappers nest, and what they start is read the same way", () => {
  assertReadAs("python3 -m unittest", ["timeout 900 nice -n 15 env A=b python3 -m unittest"]);
  assertReadAs(null, ["timeout 900 nice -n 15 make"]);
});

test("HEY-434: a shell, a script and an empty command are unknown", () => {
  assertReadAs(null, ["sh -c tsc", "bash -c tsc", "./run-tests.sh", "constructor tsc", "toString"]);
  assert.equal(oneProcessCommand([]), null);
});

test("HEY-467: only the wrappers that time or nice a command are taken off, with their options, and one with options not read is left", () => {
  for (const argv of [["nohup", "make"], ["timeout", "5", "make"], ["nice", "make"], ["ionice", "-c", "3", "make"]]) assert.deepEqual(pastTimingWrappers(argv), ["make"], argv.join(" "));
  for (const argv of [["env", "A=1", "make"], ["timeout", "--unread", "5", "make"], ["nohup"]]) assert.deepEqual(pastTimingWrappers(argv), argv, argv.join(" "));
});
