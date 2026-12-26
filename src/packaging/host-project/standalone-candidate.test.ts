/**
 * The project is read from `host.json`, never from three directories above the tool, because in the standalone repository that is the home directory.
 * Each reading is a child process, because the module resolves `HOME_CHECKOUT` once at import and a second import in the same process would return the cached answer.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME_CHECKOUT, HOST_ENV, resolveHomeCheckout } from "../../project/project-config.ts";
import { HOST_CONFIG_ENV } from "../../host/host-config.ts";
import { linkToolchain } from "../tool-copy/copied-tool-fixture.ts";
import type { Reading, Refusal } from "./standalone-candidate.types.ts";

/** The project's checkout, whose declaration the labels are read from. */
const REPO = HOME_CHECKOUT;
/** The tool's own `src`. It is a separate tree from the project here, so neither can be found by counting directories up from this file. */
const TOOL_SRC = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CHILD_TIMEOUT_MS = 30_000;
const UP_THREE = 3;

/** What a child prints: the labels it resolved, which is the whole of "whose project did it read". */
const PRINT_LABELS = `
  const v = await import(process.argv[1] + "/project/project-vocabulary.ts");
  console.log(JSON.stringify({ backlog: v.BACKLOG_LABEL, lane: v.LANE_PREFIX, session: v.SESSION_PREFIX, acceptance: v.ACCEPTANCE_FIELD }));
`;

/** Labels no project but this fixture would choose. */
const FIXTURE_LABELS = { backlog: "icebox", lane: "area:", session: "owner:", acceptance: "Proof" };

const scratchDirectories: string[] = [];
test.after(() => {
  for (const directory of scratchDirectories) rmSync(directory, { recursive: true, force: true });
});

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
function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), "standalone-candidate-"));
  scratchDirectories.push(directory);
  return directory;
}

/**
 * A host file naming one project `id` at `checkout`, as the real one's `primary` and `projects` do.
 * @param directory the directory the host file is written into
 * @param hostFields the fields written beside `schema`
 */
function writeHost(directory: string, hostFields: Record<string, unknown>): string {
  const path = join(directory, "host.json");
  writeFileSync(path, JSON.stringify({ schema: 1, ...hostFields }));
  return path;
}

/** a11ign's own declaration with the vocabulary words a second project would choose. */
function fixtureProject(): string {
  const checkout = join(scratch(), "fixture-project");
  mkdirSync(join(checkout, ".agent-org"), { recursive: true });
  const declaration = JSON.parse(readFileSync(join(REPO, ".agent-org/project.json"), "utf8"));
  declaration.vocabulary.labels.backlog = FIXTURE_LABELS.backlog;
  declaration.vocabulary.prefixes.lane = FIXTURE_LABELS.lane;
  declaration.vocabulary.prefixes.session = FIXTURE_LABELS.session;
  declaration.vocabulary.templateFields.acceptance = FIXTURE_LABELS.acceptance;
  writeFileSync(join(checkout, ".agent-org/project.json"), JSON.stringify(declaration));
  return checkout;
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

const A11IGN_LABELS = (() => {
  const vocabulary = JSON.parse(readFileSync(join(REPO, ".agent-org/project.json"), "utf8")).vocabulary;
  return {
    backlog: vocabulary.labels.backlog,
    lane: vocabulary.prefixes.lane,
    session: vocabulary.prefixes.session,
    acceptance: vocabulary.templateFields.acceptance,
  };
})();

test("the fixture's words are not a11ign's, so 'the fixture's labels' cannot be a11ign's read back", () => {
  for (const key of Object.keys(FIXTURE_LABELS) as (keyof typeof FIXTURE_LABELS)[]) {
    assert.notEqual(FIXTURE_LABELS[key], A11IGN_LABELS[key], key);
  }
});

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

test("a host file whose primary holds a fixture project gives THE FIXTURE's labels and none of a11ign's", () => {
  const checkout = fixtureProject();
  const host = writeHost(scratch(), { primary: "acme", projects: [{ id: "acme", checkout }] });
  const labels = labelsOf(readIn(standaloneTree(), host));
  assert.deepEqual(labels, FIXTURE_LABELS);
});

test("`primary` picks the project: a second declared project is not the one read", () => {
  const checkout = fixtureProject();
  const host = writeHost(scratch(), {
    primary: "acme",
    projects: [{ id: "other", checkout: REPO }, { id: "acme", checkout }],
  });
  const reading = readIn(standaloneTree(), host);
  assert.deepEqual(labelsOf(reading), FIXTURE_LABELS);
});

test("POSITIVE CONTROL: a host file whose primary is a11ign's checkout gives a11ign's labels from the standalone tree", () => {
  const host = writeHost(scratch(), { primary: "a11ign", projects: [{ id: "a11ign", checkout: REPO }] });
  const reading = readIn(standaloneTree(), host);
  assert.deepEqual(labelsOf(reading), A11IGN_LABELS);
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
    const reading = readIn(standaloneTree(), hostPath);
    assert.notEqual(reading.status, 0);
    assert.match(reading.stderr, /ProjectDeclarationRefusal/);
    assert.ok(reading.stderr.includes(hostPath), `the refusal does not name ${hostPath}:\n${reading.stderr}`);
    assert.match(reading.stderr, refusal.reason);
    assert.ok(!reading.stderr.includes(".agent-org/project.json"), `it fell back to up-three:\n${reading.stderr}`);
  });
}

test("an EMPTY $ATOMAUT_HOST is unset, as `hostConfigPath` reads it", () => {
  const beside = fixtureProject();
  assert.equal(resolveHomeCheckout({ env: { [HOST_ENV]: "" }, beside }), beside);
  assert.equal(resolveHomeCheckout({ env: {}, beside }), beside);
});

test("the two modules that name the variable agree, and this process (variable unset) resolved the tree it is in", () => {
  assert.equal(HOST_ENV, HOST_CONFIG_ENV);
  if (process.env[HOST_ENV] === undefined) assert.equal(join(HOME_CHECKOUT, "packages/agent-org/src"), TOOL_SRC);
});
