/** HEY-677: the profiles the watcher ends are added up into one line of where the board thread's time went */
import assert from "node:assert/strict";
import { test } from "node:test";

import { profileOf } from "../loop-holds/profile-fixture.test.support.ts";
import { busyTally, LINE_AFTER_US } from "./busy-tally.ts";

/** A made profile of `samples`, each a stack and how many times it was sampled, `ms` long. */
function sampled(ms: number, samples: readonly [string, number][]) {
  const profile = profileOf(samples.flatMap(([stack, hits]) => Array.from({ length: hits }, (): [string, number] => [stack, 1])));
  const nodes = profile.nodes.map((node) => ({ ...node, hitCount: profile.samples?.filter((id) => id === node.id).length ?? 0 }));
  return { nodes, startTime: 0, endTime: ms * 1000 };
}

function tally() {
  const said: string[] = [];
  return { said, add: busyTally({ name: "test", root: "/checkout", err: (line) => { said.push(line); } }) };
}

test("the line gives the share busy, garbage collection's, and the five calls with the most time in order, each with our nearest frame", () => {
  const { said, add } = tally();
  add(sampled(600_000, [
    ["(idle)", 50], ["(garbage collector)", 10], ["lstatSync > found", 12], ["readFileSync > spin", 9], ["parse > one", 7], ["two", 6], ["library > three", 4], ["parse", 2],
  ]));
  assert.deepEqual(said, ["test: the board thread was busy 50.0% of 10 minutes, garbage collection 10.0%, most in: lstatSync at src/found.ts:105 12.0%; "
    + "readFileSync at src/spin.ts:5 9.0%; parse at src/one.ts:1 7.0%; two at src/two.ts:1 6.0%; parseYaml at src/three.ts:1 4.0% level=info\n"]);
});

test("profiles a hold ended early are added up, and the next line starts from nothing", () => {
  const { said, add } = tally();
  const half = LINE_AFTER_US / 2000;
  add(sampled(half, [["two", 1]]));
  add(sampled(half - 1, [["(idle)", 1]]));
  assert.deepEqual(said, []);
  add(sampled(1, [["two", 1]]));
  assert.equal(said.length, 1);
  assert.match(said[0] ?? "", /busy 50\.0% of 9 minutes, .* two at src\/two\.ts:1 50\.0% level=info/);
  add(sampled(half * 2, [["spin", 1]]));
  assert.match(said[1] ?? "", /busy 100\.0% of 9 minutes, garbage collection 0\.0%, most in: spin at src\/spin\.ts:5 100\.0% level=info/);
});

test("a profile with no sample adds nothing", () => {
  const { said, add } = tally();
  add({ nodes: profileOf([]).nodes, startTime: 0, endTime: LINE_AFTER_US });
  assert.deepEqual(said, []);
});
