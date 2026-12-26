// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- copies the tool into scratch trees and imports it in node children; nothing reaches `gh` or a remote
/**
 * The trees a child imports the tool from: the standalone layout, where nothing within three levels of `src` declares a project, and the product
 * layout, where the declaration sits above it. The rest of the resolution is `standalone-candidate.test.ts`, which starts no program.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME_CHECKOUT, HOST_ENV } from "../../project/project-config.ts";
import { linkToolchain } from "../tool-copy/copied-tool-fixture.ts";
import { a11ignLabels, FIXTURE_LABELS, fixtureProject, removeScratch, scratch, writeHost } from "./standalone-candidate.test.support.ts";
import type { Reading } from "./standalone-candidate.types.ts";

/** The project's checkout, whose declaration the labels are read from. */
const REPO = HOME_CHECKOUT;
/** The tool's own `src`. It is a separate tree from the project here, so neither can be found by counting directories up from this file. */
const TOOL_SRC = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CHILD_TIMEOUT_MS = 30_000;
const UP_THREE = 3;

test.after(removeScratch);

/** What a child prints: the labels it resolved, which is the whole of "whose project did it read". */
const PRINT_LABELS = `
  const v = await import(process.argv[1] + "/project/project-vocabulary.ts");
  console.log(JSON.stringify({ backlog: v.BACKLOG_LABEL, lane: v.LANE_PREFIX, session: v.SESSION_PREFIX, acceptance: v.ACCEPTANCE_FIELD }));
`;

/**
 * `src` copied as the standalone repository lays it out, tests left behind: `<scratch>/tool/src`.
 * The tool's one declared dependency is linked, so `tool/src` resolves its bare specifiers.
 * The standalone repository's own `package.json` is written, since without it tsx loads the `.ts` files as CommonJS.
 */
function standaloneTree(): string {
  const source = join(scratch(), "tool", "src");
  cpSync(TOOL_SRC, source, { recursive: true, filter: (from) => !/\.test\.[mc]?[jt]s$/.test(from) });
  linkToolchain(join(source, ".."));
  writeFileSync(join(source, "..", "package.json"), '{"type":"module"}');
  return source;
}
/**
 * Imports `<src>/project/project-vocabulary.ts` in a child with `$ATOMAUT_HOST` as given (`undefined` removes it, whatever this process holds).
 * The child runs in a scratch directory in no repository, because a standalone tool answers the repository it runs in when that holds a declaration.
 * @param source the `src` tree the child imports from
 * @param host the host file to set `$ATOMAUT_HOST` to, or `undefined` to unset it
 */
function readIn(source: string, host: string | undefined): Reading {
  const environment = { ...process.env };
  delete environment[HOST_ENV];
  if (host !== undefined) environment[HOST_ENV] = host;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", PRINT_LABELS, source],{ env: environment, cwd: scratch(), encoding: "utf8", timeout: CHILD_TIMEOUT_MS });
  return { status: child.status, stdout: child.stdout, stderr: child.stderr };
}

function labelsOf(reading: Reading): unknown {
  assert.equal(reading.status, 0, `the child failed:\n${reading.stderr}`);
  return JSON.parse(reading.stdout);
}

const A11IGN_LABELS = a11ignLabels(REPO);

test("the scratch tree really is the standalone layout: nothing within three levels of src declares a project", () => {
  const source = standaloneTree();
  let level = source;
  for (let up = 0; up <= UP_THREE; up += 1) {
    assert.equal(existsSync(join(level, ".agent-org")), false, `${level} holds .agent-org`);
    level = dirname(level);
  }
  const threeUp = dirname(dirname(dirname(source)));
  assert.equal(resolve(source, "../../.."), threeUp);
});

test("POSITIVE CONTROL: the same tree with $ATOMAUT_HOST unset REFUSES naming the variable, not an ENOENT on a file nobody wrote (#3039)", () => {
  const reading = readIn(standaloneTree(), undefined);
  assert.notEqual(reading.status, 0);
  assert.match(reading.stderr, /ProjectDeclarationRefusal/);
  assert.match(reading.stderr, /ATOMAUT_HOST/);
  assert.doesNotMatch(reading.stderr, /ENOENT/);
});

test("POSITIVE CONTROL: a host file whose primary is a11ign's checkout gives a11ign's labels from the standalone tree", () => {
  const host = writeHost(scratch(), { primary: "a11ign", projects: [{ id: "a11ign", checkout: REPO }] });
  const reading = readIn(standaloneTree(), host);
  assert.deepEqual(labelsOf(reading), A11IGN_LABELS);
});

test("a host file whose primary holds a fixture project gives THE FIXTURE's labels and none of a11ign's", () => {
  const checkout = fixtureProject(REPO);
  const host = writeHost(scratch(), { primary: "acme", projects: [{ id: "acme", checkout }] });
  const reading = readIn(standaloneTree(), host);
  assert.deepEqual(labelsOf(reading), FIXTURE_LABELS);
});

test("`primary` picks the project: a second declared project is not the one read", () => {
  const checkout = fixtureProject(REPO);
  const host = writeHost(scratch(), {
    primary: "acme",
    projects: [{ id: "other", checkout: REPO }, { id: "acme", checkout }],
  });
  const reading = readIn(standaloneTree(), host);
  assert.deepEqual(labelsOf(reading), FIXTURE_LABELS);
});

/**
 * The product tree's layout: `src` at `packages/agent-org/src` with the project's declaration three directories above it.
 * The package's own `package.json` is written, since without it tsx loads the `.ts` files as CommonJS.
 */
function productTree(): string {
  const root = scratch();
  const source = join(root, "packages/agent-org/src");
  cpSync(TOOL_SRC, source, { recursive: true, filter: (from) => !/\.test\.[mc]?[jt]s$/.test(from) });
  linkToolchain(join(root, "packages/agent-org"));
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  cpSync(join(REPO, ".agent-org/project.json"), join(root, ".agent-org/project.json"));
  writeFileSync(join(root, "packages/agent-org/package.json"), '{"type":"module"}');
  return source;
}

test("$ATOMAUT_HOST unset, in the product tree, still gives a11ign's own labels", () => {
  const reading = readIn(productTree(), undefined);
  assert.deepEqual(labelsOf(reading), A11IGN_LABELS);
});
