// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure: a version is text
import { test } from "node:test";
import { CONCERNS } from "./concerns.ts";
import { CONTRACT_VERSION, majorOf, READ_MAJORS, doesReadConcernContract, doesReadMajor, unreadMajorRefusal } from "./version.ts";
import { READ_CONTRACT_MAJORS, isReadContract } from "../ticket-mode/plugin-settings/plugin-contract.ts";
import assert from "node:assert/strict";

const contract = (version: string) => ({ contract: version, agentOrg: ">=0.1.0 <1.0.0", provides: {}, needs: { connectors: [], commands: [] } });


test("a contract version is <major>.<minor>, and nothing else", () => {
  for (const version of ["1.0", "1.12", "10.3"]) assert.match(version, CONTRACT_VERSION, version);
  for (const version of ["1", "1.0.0", "v1.0", "1.x", "", "1."]) assert.doesNotMatch(version, CONTRACT_VERSION, JSON.stringify(version));
});

test("a minor only adds and a major breaks: major 1 is read at 1.0 and at 1.7, and major 2 is not read at 2.0", () => {
  assert.equal(majorOf("1.7"), 1);
  assert.equal(doesReadConcernContract("tracker", "1.0"), true);
  assert.equal(doesReadConcernContract("tracker", "1.7"), true);
  assert.equal(doesReadConcernContract("tracker", "2.0"), false);
  assert.equal(doesReadConcernContract("tracker", "0.9"), false, "major 0 is not major 1");
  assert.equal(doesReadMajor([1, 2], "2.0"), true, "a release that reads two majors reads both");
});

test("this atomaut reads major 1 of every concern's contract but the code host's, which is major 5, and the reviewer's, which is major 2", () => {
  assert.deepEqual(Object.fromEntries(CONCERNS.map((concern) => [concern, READ_MAJORS[concern]])), { tracker: [1], codeHost: [5], publisher: [1], reviewer: [2], exposure: [1], messaging: [1] });
});

test("A11-379, A11-395: a reviewer plugin of contract 1.x, whose calls answer the value, and a code host of 3.x, whose event operations do, or of 4.x, which takes the later arguments one by one, are refused", () => {
  assert.equal(doesReadConcernContract("reviewer", "1.11"), false);
  assert.equal(doesReadConcernContract("reviewer", "2.0"), true);
  assert.equal(doesReadConcernContract("codeHost", "2.1"), false);
  assert.equal(doesReadConcernContract("codeHost", "3.0"), false);
  assert.equal(doesReadConcernContract("codeHost", "4.19"), false);
  assert.equal(doesReadConcernContract("codeHost", "5.0"), true);
  assert.equal(unreadMajorRefusal("atomic", "reviewer", { version: "1.11" }), "plugin atomic implements reviewer contract 1.11; this atomaut reads reviewer 2.x: update atomaut, or use a plugin of a major it reads");
});

test("the refusal names the plugin, the concern, the version it declares, what is read and the fix", () => {
  assert.equal(unreadMajorRefusal("fake-tracker", "tracker", { version: "2.0" }), "plugin fake-tracker implements tracker contract 2.0; this atomaut reads tracker 1.x: update atomaut, or use a plugin of a major it reads");
  assert.match(unreadMajorRefusal("p", "codeHost", { version: "3.1", reads: [1, 2] }), /reads codeHost 1\.x and 2\.x/);
});

test("the Claude plugin contract's rule is this one: its reader shares the parser", () => {
  assert.deepEqual(READ_CONTRACT_MAJORS, [1]);
  assert.equal(isReadContract(contract("1.4")), true);
  assert.equal(isReadContract(contract("2.0")), false);
});
