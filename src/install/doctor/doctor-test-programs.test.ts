// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the doctor's reads of this machine are injected: no file is read and no program is looked up
/** HEY-238: the doctor's `test programs` row warns, on a host with an atomaut clone, that `jq` is not on PATH, and says nothing on a host without one. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { testProgramChecks } from "./doctor-test-programs.ts";
import type { DoctorDependencies } from "./doctor-dependencies.types.ts";

const packages: Record<string, string> = {
  "/r/atomaut/package.json": JSON.stringify({ name: "atomaut" }),
  "/r/other/package.json": JSON.stringify({ name: "something-else" }),
  "/r/broken/package.json": "{ not json",
  "/r/array/package.json": "[]",
};
const read = (path: string): string => {
  const text = packages[path];
  if (text === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
  return text;
};
const without = (): null => null;
const row = (clones: Record<string, string>, over: Partial<Pick<DoctorDependencies, "which" | "platform">> = {}) =>
  testProgramChecks(clones, { readFile: read, which: over.which ?? without, platform: over.platform ?? "linux" });

test("HEY-238: an atomaut clone and no jq is one warning row that names jq and the Linux fix", () => {
  const rows = row({ atomaut: "/r/atomaut" });
  assert.equal(rows.length, 1);
  const [check] = rows;
  assert.deepEqual([check.name, check.ok, check.warning], ["test programs", true, true]);
  assert.match(check.detail, /jq is not on PATH/);
  assert.match(check.detail, /only CI runs them/);
  assert.match(check.fix ?? "", /package manager/);
  assert.match(check.fix ?? "", /sudo apt-get install -y jq/);
});

test("HEY-238: on macOS the fix is brew", () => {
  const [check] = row({ atomaut: "/r/atomaut" }, { platform: "darwin" });
  assert.match(check.fix ?? "", /brew install jq/);
  assert.doesNotMatch(check.fix ?? "", /apt-get/);
});

test("HEY-238: an atomaut clone and jq on PATH is an ok row that gives its path", () => {
  const [check] = row({ atomaut: "/r/atomaut" }, { which: (name) => (name === "jq" ? "/usr/bin/jq" : null) });
  assert.deepEqual([check.name, check.ok, check.warning, check.fix], ["test programs", true, undefined, null]);
  assert.match(check.detail, /\/usr\/bin\/jq/);
  assert.equal(check.repair, undefined);
});

test("HEY-238: no atomaut clone, no clones, or a package.json that is missing or invalid gives no row and throws nothing", () => {
  assert.deepEqual(row({}), []);
  assert.deepEqual(row({ other: "/r/other" }), []);
  assert.deepEqual(row({ gone: "/r/gone" }), []);
  assert.deepEqual(row({ broken: "/r/broken" }), []);
  assert.deepEqual(row({ array: "/r/array" }), []);
});

test("HEY-238: an atomaut clone listed under another key is still recognised", () => {
  assert.equal(row({ first: "/r/other", "my-checkout": "/r/atomaut" }).length, 1);
});

test("HEY-238: the missing-jq row's repair names access and has nothing to run", () => {
  const [check] = row({ atomaut: "/r/atomaut" });
  assert.equal(check.repair?.item, "access");
  assert.equal(check.repair !== undefined && "run" in check.repair, false);
});
