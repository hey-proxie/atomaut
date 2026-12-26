/**
 * The project is read from `host.json`, never from three directories above the tool, because in the standalone repository that is the home directory.
 * These cases hand `resolveHomeCheckout` what it reads; the trees a child imports from are `standalone-candidate.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME_CHECKOUT, HOST_ENV, ProjectDeclarationRefusal, resolveHomeCheckout } from "../../project/project-config.ts";
import { parseVocabulary } from "../../project/project-vocabulary.ts";
import { HOST_CONFIG_ENV } from "../../host/host-config.ts";
import { a11ignLabels, FIXTURE_LABELS, fixtureProject, removeScratch, scratch, writeHost } from "./standalone-candidate.test.support.ts";
import type { Refusal } from "./standalone-candidate.types.ts";

/** The project's checkout, which a fallback would answer. */
const REPO = HOME_CHECKOUT;
/** The tool's own `src`. */
const TOOL_SRC = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

test.after(removeScratch);

/** The labels of the project `host` names: whose declaration was read. */
function labelsFrom(host: string): unknown {
  const checkout = resolveHomeCheckout({ env: { [HOST_ENV]: host }, beside: REPO });
  const declaration = readFileSync(join(checkout, ".agent-org/project.json"), "utf8");
  const { labels, prefixes, templateFields } = parseVocabulary(JSON.parse(declaration));
  return { backlog: labels.backlog, lane: prefixes.lane, session: prefixes.session, acceptance: templateFields.acceptance };
}

test("the fixture's words are not a11ign's, so 'the fixture's labels' cannot be a11ign's read back", () => {
  for (const key of Object.keys(FIXTURE_LABELS) as (keyof typeof FIXTURE_LABELS)[]) {
    assert.notEqual(FIXTURE_LABELS[key], a11ignLabels(REPO)[key], key);
  }
});

test("a host file whose primary holds a fixture project gives THE FIXTURE's labels and none of a11ign's", () => {
  const checkout = fixtureProject(REPO);
  const host = writeHost(scratch(), { primary: "acme", projects: [{ id: "acme", checkout }] });
  assert.deepEqual(labelsFrom(host), FIXTURE_LABELS);
});

test("`primary` picks the project: a second declared project is not the one read", () => {
  const checkout = fixtureProject(REPO);
  const host = writeHost(scratch(), {
    primary: "acme",
    projects: [{ id: "other", checkout: REPO }, { id: "acme", checkout }],
  });
  assert.deepEqual(labelsFrom(host), FIXTURE_LABELS);
});

const REFUSALS: Refusal[] = [
  { name: "a path that does not exist", make: () => join(scratch(), "no-such-host.json"), reason: /cannot be read/ },
  {
    name: "a file that is not JSON",
    make: () => {
      const path = join(scratch(), "host.json");
      writeFileSync(path, "this is { not json");
      return path;
    },
    reason: /not valid JSON/,
  },
  {
    name: "a host file whose primary names no project",
    make: () => writeHost(scratch(), { primary: "ghost", projects: [{ id: "acme", checkout: REPO }] }),
    reason: /`ghost` is not one of `projects`/,
  },
  {
    name: "a host file with no primary",
    make: () => writeHost(scratch(), { projects: [{ id: "acme", checkout: REPO }] }),
    reason: /`primary` REFUSED: it is missing/,
  },
  {
    name: "a primary whose checkout is not absolute",
    make: () => writeHost(scratch(), { primary: "acme", projects: [{ id: "acme", checkout: "relative/path" }] }),
    reason: /must be an absolute path/,
  },
];

for (const refusal of REFUSALS) {
  test(`REFUSES ${refusal.name}, naming the path, and does not fall back to up-three`, () => {
    const hostPath = refusal.make();
    assert.throws(() => resolveHomeCheckout({ env: { [HOST_ENV]: hostPath }, beside: REPO }), (error: unknown) => {
      assert.ok(error instanceof ProjectDeclarationRefusal, String(error));
      assert.ok(error.message.includes(hostPath), `the refusal does not name ${hostPath}:\n${error.message}`);
      assert.match(error.message, refusal.reason);
      assert.ok(!error.message.includes(".agent-org/project.json"), `it fell back to up-three:\n${error.message}`);
      return true;
    });
  });
}

test("an EMPTY $ATOMAUT_HOST is unset, as `hostConfigPath` reads it", () => {
  const beside = fixtureProject(REPO);
  assert.equal(resolveHomeCheckout({ env: { [HOST_ENV]: "" }, beside }), beside);
  assert.equal(resolveHomeCheckout({ env: {}, beside }), beside);
});

test("the two modules that name the variable agree, and this process (variable unset) resolved the tree it is in", () => {
  assert.equal(HOST_ENV, HOST_CONFIG_ENV);
  if (process.env[HOST_ENV] === undefined) assert.equal(join(HOME_CHECKOUT, "packages/agent-org/src"), TOOL_SRC);
});
