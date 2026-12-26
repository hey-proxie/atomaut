// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `spawnEnvironment` and the brief sentences only build values and the fixture roles directories are temp dirs; nothing here reaches `gh` or `herdr`
import { test } from "node:test";
import type { HostVariableBody, HostVariableRestore } from "./wake-spawn-host-environment.types.ts";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { addressed } from "../../wake/fyi-queue.ts";
import { spawnEnvironment, whyNoHost } from "../../wake/pull-request-spawn-orders.ts";
import { hostConfigPath, HOST_CONFIG_ENV, HOST_DECLARATION_PATH } from "../../host/host-config.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { engineerBriefSentence, briefRoleSentence } from "../../sessions/spawn-role-brief.ts";
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";

/**
 * Run `body` with `ATOMAUT_HOST` set to `value`, or ABSENT when `value` is `undefined`; the caller's own value is put back.
 * @param value the host declaration's path to set, or undefined to leave the variable absent
 * @param body the code to run while the variable is so set
 */
function withHostVariable<T>(value: string | undefined, body: HostVariableBody<T>): T {
  const restore = setHostVariable(value);
  try {
    return body();
  } finally {
    restore();
  }
}

/**
 * Sets `ATOMAUT_HOST` to `value`, or deletes it, and returns the function that puts the caller's own value back.
 * @param value the host declaration's path to set, or undefined to leave the variable absent
 */
function setHostVariable(value: string | undefined): HostVariableRestore {
  const isHad = Object.hasOwn(process.env, HOST_CONFIG_ENV);
  const before = process.env[HOST_CONFIG_ENV];
  if (value === undefined) delete process.env[HOST_CONFIG_ENV]; else process.env[HOST_CONFIG_ENV] = value;
  return () => {
    if (isHad) process.env[HOST_CONFIG_ENV] = before; else delete process.env[HOST_CONFIG_ENV];
  };
}

/**
 * The path a brief sentence names: the one backtick-quoted span after "read".
 * @param sentence the brief sentence that names the path
 */
const namedPath = (sentence: string) => /read `([^`]+)`/.exec(sentence)?.[1] ?? "";

/**
 * A project root with a declaration and a roles directory holding exactly `files`.
 * @param files the role file names to write into the roles directory
 */
function fixtureRoot(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "wake-spawn-host-env-"));
  mkdirSync(join(root, ".agent-org/roles"), { recursive: true });
  writeFileSync(join(root, ".agent-org/project.json"), JSON.stringify({ roles: { dir: ".agent-org/roles" } }));
  for (const file of files) writeFileSync(join(root, ".agent-org/roles", file), `# ${file}\n`);
  return root;
}

test("POSITIVE CONTROL: the spawn environment holds ATOMAUT_HOST equal to hostConfigPath(), the variable set in the caller's environment", () => {
  const named = "/somewhere/host.json";
  const environment = withHostVariable(named, () => ({ spawned: spawnEnvironment(), resolved: hostConfigPath() }));
  assert.equal(environment.resolved, named, "the control's fixture: the resolution is the variable's value");
  assert.equal(environment.spawned[HOST_CONFIG_ENV], named);
  assert.equal(environment.spawned.GH_CONFIG_DIR, "/home/agent/workers/gh", "the account the gate already laid is still there");
});

test("the variable ABSENT from the caller's environment still gives the pane the file the gate resolved, never nothing", () => {
  const { spawned, resolved } = withHostVariable(undefined, () => ({ spawned: spawnEnvironment(), resolved: hostConfigPath() }));
  assert.equal(resolved, join(HOME_CHECKOUT, HOST_DECLARATION_PATH), "the fallback is the declaration in the checkout the tool runs from");
  assert.equal(spawned[HOST_CONFIG_ENV], resolved);
  assert.ok(isAbsolute(spawned[HOST_CONFIG_ENV] ?? ""), "an absolute path, so a pane in any worktree reads the one file");
});

test("an override of ATOMAUT_HOST wins, and an override of another key leaves it in place", () => {
  const overridden = withHostVariable("/gate/host.json", () => spawnEnvironment({ [HOST_CONFIG_ENV]: "/caller/host.json" }));
  assert.equal(overridden[HOST_CONFIG_ENV], "/caller/host.json");
  const other = withHostVariable("/gate/host.json", () => spawnEnvironment({ GH_CONFIG_DIR: "/home/agent/leads/gh" }));
  assert.deepEqual(other, { GH_CONFIG_DIR: "/home/agent/leads/gh", [HOST_CONFIG_ENV]: "/gate/host.json" });
});

test("the brief sentence for the engineer and for the orchestrator names an absolute path that exists", () => {
  const root = fixtureRoot(["engineer.md", "orchestrator.md"]);
  try {
    assertBriefSentencesName(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function assertBriefSentencesName(root: string) {
  for (const role of ["engineer", "orchestrator"]) assertRoleSentenceNamesFile(root, role);
  const relative = namedPath(engineerBriefSentence(".agent-org/roles/engineer.md"));
  assert.equal(relative, join(HOME_CHECKOUT, ".agent-org/roles/engineer.md"));
  assert.equal(namedPath(engineerBriefSentence("/elsewhere/engineer.md")), "/elsewhere/engineer.md", "an absolute one is left as given");
}

function assertRoleSentenceNamesFile(root: string, role: string) {
  const named = namedPath(briefRoleSentence(role, root));
  assert.equal(named, join(root, ".agent-org/roles", `${role}.md`), role);
  assert.ok(isAbsolute(named) && existsSync(named), `${role}: ${named} is absolute and a file`);
}

test("the prompt a spawned seat is sent carries that absolute path and no bare relative one (the negative control: the relative form is what it was)", () => {
  const prompt = addressed({ session: "engineers", prompt: "claim row 850 as `<you>`", cause: "ready-row-unclaimed" }, "worker-9",
    { spawned: { row: 850, branch: "agent/a-spawned-850", worktree: "/tmp/wt-850", launchDir: "/tmp/wt-850" } });
  const named = namedPath(prompt);
  assert.ok(isAbsolute(named) && named.endsWith("/.agent-org/roles/engineer.md"), `the prompt names ${named || "nothing"}`);
  assert.ok(existsSync(named), `${named} exists in the home project`);
  assert.doesNotMatch(prompt, /read `\.agent-org\//, "the sentence no longer begins a relative path");
});

test("a host declaration that is not a file (absent, empty or a directory) refuses the spawn, naming it; a file, and an environment that names none, do not", () => {
  const root = fixtureRoot([]);
  try {
    assertPresentFileIsNoRefusal(root);
    assertNoFileRefusals(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function assertPresentFileIsNoRefusal(root: string) {
  const present = join(root, "host.json");
  writeFileSync(present, "{}");
  assert.equal(whyNoHost({ [HOST_CONFIG_ENV]: present }), null, "POSITIVE CONTROL: a file that exists is no refusal");
}

function assertNoFileRefusals(root: string) {
  const absent = join(root, "gone.json");
  assert.match(whyNoHost({ [HOST_CONFIG_ENV]: absent }) ?? "", new RegExp(`${HOST_CONFIG_ENV} names "${absent}", which is not a file`));
  assert.match(whyNoHost({ [HOST_CONFIG_ENV]: "" }) ?? "", /which is not a file/, "an empty value names no file either");
  assert.match(whyNoHost({ [HOST_CONFIG_ENV]: root }) ?? "", new RegExp(`names "${root}", which is not a file`),
    "a DIRECTORY that exists is not a host declaration (the reviewer's reproduction was `/tmp`; `existsSync` says true for it)");
  assert.match(whyNoHost({ [HOST_CONFIG_ENV]: tmpdir() }) ?? "", /which is not a file/, "the reviewer's own reproduction, the temp directory");
  assert.equal(whyNoHost({}), null, "a caller's own environment that names none is its decision, as an override is");
  assert.equal(whyNoHost({ [HOST_CONFIG_ENV]: absent }, () => true), null, "the file test is the seam's: it is read, not assumed");
}

/**
 * What `wake.ts` must still do, read from a copy of its text; the problems found, none when it holds.
 * @param source the text of `wake.ts`, or a copy of it
 */
function spawnProblems(source: string): string[] {
  const problems: string[] = [];
  const start = source.indexOf("export function spawnEnvironment(");
  const body = start === -1 ? "" : source.slice(start, source.indexOf("\n}\n", start));
  if (!/\[HOST_CONFIG_ENV\]: hostConfigPath\(\)/.test(body)) problems.push("spawnEnvironment no longer lays ATOMAUT_HOST from hostConfigPath()");
  if (!body.includes("...override") || body.indexOf("...override") < body.indexOf("hostConfigPath()")) problems.push("an override no longer wins over the host");
  const worker = source.slice(source.indexOf("function spawnWorker("));
  const refused = worker.indexOf("whyNoHost(environment");
  if (refused === -1 || refused > worker.indexOf("claimer?.claim(")) problems.push("spawnWorker no longer refuses an unreadable host before the claim");
  return problems;
}

test("MUTATION: a wake.ts that drops the key, lets the host win over an override, or refuses after the claim is named by its own problem", () => {
  const source = moduleSource("wake.ts");
  assert.deepEqual(spawnProblems(source), [], "the real text holds");
  const dropped = source.replace("[HOST_CONFIG_ENV]: hostConfigPath(), ", "");
  assert.notEqual(dropped, source, "the key-dropping fixture really differs");
  assert.deepEqual(spawnProblems(dropped), ["spawnEnvironment no longer lays ATOMAUT_HOST from hostConfigPath()"]);
  const flipped = source.replace("{ GH_CONFIG_DIR: WORKERS_GH_CONFIG_DIR, [HOST_CONFIG_ENV]: hostConfigPath(), ...override }",
    "{ GH_CONFIG_DIR: WORKERS_GH_CONFIG_DIR, ...override, [HOST_CONFIG_ENV]: hostConfigPath() }");
  assert.notEqual(flipped, source, "the override-flipping fixture really differs");
  assert.deepEqual(spawnProblems(flipped), ["an override no longer wins over the host"]);
  const late = source.replace("const unhosted = whyNoHost(environment, isFile);", "const unhosted = null as string | null;");
  assert.notEqual(late, source, "the refusal-dropping fixture really differs");
  assert.deepEqual(spawnProblems(late), ["spawnWorker no longer refuses an unreadable host before the claim"]);
});
