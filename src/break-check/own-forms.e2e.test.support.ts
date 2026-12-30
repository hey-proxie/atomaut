/** HEY-489: a made-up repository with no selector, and a `break-check` of one of the forms that need none */
import assert from "node:assert/strict";
import { afterEach } from "node:test";

import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { listening, written } from "./break-check.e2e.test.support.ts";
import type { Files } from "./break-check.e2e.test.types.ts";
import { breakCheck } from "./command.ts";
import type { BreakCheckDependencies } from "./index/command.types.ts";
import { canSandbox } from "./one-run/isolation.ts";

/** A repository whose committed files are `base`, with `changed` written over them and not committed. */
export function bareRepository(base: Files, changed: Files = {}): string {
  const root = temporaryDirectory("break-check-own-");
  written(root, base);
  fixtureGit(root, "init", "--quiet");
  fixtureGit(root, "add", "--all");
  fixtureGit(root, "commit", "--quiet", "--message=base");
  written(root, changed);
  return root;
}

export const faultsFile = (faults: ReadonlyArray<readonly [name: string, path: string, old: string, text: string]>): string =>
  JSON.stringify(faults.map(([name, path, old, text]) => ({ name, path, old, new: text })));

/** `break-check` in `cwd` with `argv`, one fault at a time and no scope, and `changed` over what it depends on: its exit code and what it printed. */
export async function checked(cwd: string, argv: readonly string[], changed: Partial<BreakCheckDependencies> = {}) {
  const { lines, print } = listening();
  const dependencies = { cwd, environment: { ATOMAUT_BUDGET_JOBS: "1" }, print, complain: print, canScope: async () => false, control: { systemctl: async () => "" }, canSandbox, ...changed };
  const code = await breakCheck(argv, dependencies);
  return { code, report: lines.join("\n") };
}

export const assertLines = (report: string, ...lines: readonly string[]): void => {
  for (const line of lines) assert.ok(report.includes(line), `no "${line}" in:\n${report}`);
};

/** After each test of the file that calls it, the variables `names` of this process are as they are now. It uses `afterEach`, since the runner's `node:test` has no hook of a test's own. */
export function restoreAfterEach(...names: readonly string[]): void {
  const before = names.map((name) => [name, process.env[name]] as const);
  afterEach(() => {
    for (const [name] of before) Reflect.deleteProperty(process.env, name);
    Object.assign(process.env, Object.fromEntries(before.filter(([, value]) => value !== undefined)));
  });
}
