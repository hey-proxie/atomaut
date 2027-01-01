import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { catalogueOf } from "./catalogue.ts";
import type { CatalogueTest } from "./journeys.types.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const journeys = catalogueOf(root);

const IDS = [
  "J-INSTALL-01", "J-ONBOARD-01", "J-CONNECT-01", "J-PROVIDER-01", "J-QUEUE-01", "J-PLAN-01", "J-START-01", "J-PR-01", "J-FEEDBACK-01", "J-REVISE-01", "J-MERGE-01", "J-CLOSE-01",
  "J-RECOVER-01", "J-RECOVER-02", "J-RECOVER-03", "J-RECOVER-04", "J-RECOVER-05",
];

/** Whether `file` declares a test of exactly this `title`, written as a double-quoted string; `<group> > <title>` is a test inside a `describe` of that name. */
const isDeclared = ({ file, title }: CatalogueTest): boolean => {
  if (!existsSync(join(root, file))) return false;
  const source = readFileSync(join(root, file), "utf8").replaceAll(String.raw`\'`, "'");
  const groups = title.split(" > ");
  const name = JSON.stringify(groups.pop());
  return [`test(${name}`, `it(${name}`].some((call) => source.includes(call)) && groups.every((group) => source.includes(`describe(${JSON.stringify(group)}`));
};

test("the catalogue lists the twelve journeys and the five recoveries, each id once", () => {
  assert.deepEqual(journeys.map(({ id }) => id), IDS);
});

test("every journey says its prerequisites, actions and outcomes, and names a gap when no test proves it", () => {
  for (const journey of journeys) {
    for (const part of [journey.prerequisites, journey.actions, journey.outcomes, journey.paths]) assert.ok(part.length > 0, journey.id);
    assert.ok(journey.tests.length > 0 || journey.gaps.length > 0, journey.id);
  }
});

test("every test the catalogue names exists under that title, so a renamed test cannot drop a journey quietly", () => {
  assert.deepEqual(journeys.flatMap(({ id, tests }) => tests.filter((named) => !isDeclared(named)).map(({ file, title }) => `${id} ${file}: ${title}`)), []);
});

test("every path a journey depends on names files of the tree", () => {
  const unmatched = journeys.flatMap(({ id, paths }) => paths.filter((path) => globSync(path, { cwd: root }).length === 0).map((path) => `${id} ${path}`));
  assert.deepEqual(unmatched, []);
});

test("an existing installation behaves as before: nothing the tool ships reads the catalogue or imports the journeys", () => {
  const readers = globSync("{src,plugins}/**/*.ts", { cwd: root })
    .filter((file) => !file.startsWith("src/journeys/"))
    .filter((file) => /journeys\/(catalogue|command|host|states|report|variables)|catalogue\.json/.test(readFileSync(join(root, file), "utf8")));
  assert.deepEqual(readers, []);
});
