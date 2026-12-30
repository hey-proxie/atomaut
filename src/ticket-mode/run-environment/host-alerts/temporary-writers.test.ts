import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { prefixOf, temporaryWritersIn, TMP_WRITERS_NAMED, TMP_WRITERS_WINDOW_MS, topPrefixes } from "./temporary-writers.ts";

test("A11-303: prefixOf keeps the words a name starts with and drops the random tail, so one source is one prefix", () => {
  const cases: [string, string][] = [
    ["ae-pw-Xk3j2L", "ae-pw-*"], ["ae-tar-9f3a2c", "ae-tar-*"], ["tmp.Xk3j2L", "tmp.*"], ["a11-290-mutation-base", "a11-*"], ["pr-review-verdict-abc123", "pr-review-verdict-*"],
    ["v8-compile-cache-1000", "v8-compile-cache-*"], ["rv2-1554-corpus.mjs.orig", "rv2-*"], ["20261026T210000Z-12", "(other)"], ["plain", "(other)"], ["averyveryverylongword-x", "(other)"],
  ];
  assert.deepEqual(cases.map(([name]) => prefixOf(name)), cases.map(([, prefix]) => prefix));
});

test("A11-303: topPrefixes counts a prefix once for every name that carries it and keeps the most, most first and by name among equals", () => {
  const names = [...Array.from({ length: 4 }, (_, at) => `ae-pw-${at}x`), "tmp.a", "tmp.b", "b-q", "a-q", ...Array.from({ length: TMP_WRITERS_NAMED + 3 }, (_, at) => `fam${at}-1`)];
  const top = topPrefixes(names);
  assert.deepEqual(top.slice(0, 3), [{ prefix: "ae-pw-*", count: 4 }, { prefix: "tmp.*", count: 2 }, { prefix: "a-*", count: 1 }]);
  assert.equal(top.length, TMP_WRITERS_NAMED, "no more than the alert names");
});

test("A11-303: tmpWritersIn reads a real directory: the entries modified since the time given, by prefix, and none that are older", async () => {
  const root = temporaryDirectory("host-alerts-writers-");
  const since = Date.now() - TMP_WRITERS_WINDOW_MS;
  const stamp = (path: string, at: number): void => { utimesSync(path, new Date(at), new Date(at)); };
  for (const name of ["ae-pw-aaa111", "ae-pw-bbb222", "tmp.ccc333"]) { writeFileSync(join(root, name), ""); stamp(join(root, name), since + 60_000); }
  mkdirSync(join(root, "ae-tar-ddd444"));
  stamp(join(root, "ae-tar-ddd444"), since + 1);
  for (const name of ["ae-pw-old111", "a11-290-old222"]) { writeFileSync(join(root, name), ""); stamp(join(root, name), since - 60_000); }
  assert.deepEqual(await temporaryWritersIn(root, since), [{ prefix: "ae-pw-*", count: 2 }, { prefix: "ae-tar-*", count: 1 }, { prefix: "tmp.*", count: 1 }]);
  assert.deepEqual(await temporaryWritersIn(root, Date.now() + 60_000), [], "nothing is newer than the future");
});
