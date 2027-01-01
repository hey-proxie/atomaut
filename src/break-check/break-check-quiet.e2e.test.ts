/** HEY-439: what `break-check` answers without running a test: a change with nothing to try, and arguments it cannot use */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fixtureGit } from "../lib/git/git-fixture.ts";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { repository, written } from "./break-check.e2e.test.support.ts";
import type { Files } from "./break-check.e2e.test.types.ts";
import { breakCheck } from "./command.ts";

const VALUE = "export const value = (given: number): number => given + 1;\n";
/** A checkout whose one committed source is `VALUE`. */
const valued = copiedRepository("break-check-quiet-", (root) => {
  written(root, { "src/value.ts": VALUE });
  fixtureGit(root, "init", "--quiet");
  fixtureGit(root, "add", "--all");
  fixtureGit(root, "commit", "--quiet", "--message=base");
  return { root };
});

test("HEY-439: a change of only types, comments or a moved file asks for no copy, share or test run", async () => {
  const changes: Files[] = [
    { "src/value.ts": "export const value = (given: number | bigint): unknown => (given as number) + 1;\n" },
    { "src/value.ts": `// said\n${VALUE}` },
  ];
  const typesAndComments = changes.map((changed) => {
    const { root } = valued();
    written(root, changed);
    return root;
  });
  const moved = valued().root;
  fixtureGit(moved, "mv", "src/value.ts", "src/moved.ts");
  for (const root of [...typesAndComments, moved]) await assertNothingAsked(root);
});

/** Run break-check in `root` and check that it has nothing to try and asks for nothing. */
async function assertNothingAsked(root: string): Promise<void> {
  const lines: string[] = [];
  const unasked = (): never => assert.fail("nothing is asked for");
  const print = (text: string): void => void lines.push(text);
  const dependencies = { cwd: root, environment: {}, print, complain: unasked, canScope: unasked, control: { systemctl: unasked }, canSandbox: unasked };
  assert.equal(await breakCheck(["--base", "HEAD"], dependencies), 0);
  assert.deepEqual(lines, ["break-check: no fault to try in what changed since HEAD, so nothing was run."]);
}

test("HEY-439: wrong arguments, no merge base and no selector exit 2", async () => {
  const root = repository({ "src/value.ts": "export const value = 1;\n" }, { "src/value.ts": "export const value = 2;\n" });
  const said: string[] = [];
  const complain = (text: string): void => void said.push(text);
  const dependencies = { cwd: root, environment: {}, print: complain, complain, canScope: async () => false, control: { systemctl: async () => "" }, canSandbox: async () => false };
  assert.equal(await breakCheck(["--minutes", "0"], dependencies), 2);
  assert.equal(await breakCheck(["--base", "no-such-ref"], dependencies), 2);
  assert.equal(await breakCheck(["--base", "HEAD", "--selector", "none.ts"], dependencies), 2);
  assert.match(said.join("\n"), /--minutes must be a number above 0[\s\S]*no merge base with no-such-ref[\s\S]*none\.ts is missing/);
});

/** A source that says it starts programs, and holds `value`. */
const starts = (value: number): string => `import "node:child_process";\nexport const starts = ${value};\n`;

test("HEY-439: with no sandbox, a changed file that manages the host or starts programs is left out and named", async () => {
  const root = repository(
    { "src/install/place.ts": "export const place = 1;\n", "src/starts.ts": starts(1) },
    { "src/install/place.ts": "export const place = 2;\n", "src/starts.ts": starts(2), "src/new.ts": starts(3) },
  );
  const said: string[] = [];
  const print = (text: string): void => void said.push(text);
  const dependencies = { cwd: root, environment: { ATOMAUT_BUDGET_JOBS: "1" }, print, complain: print, canScope: async () => false, control: { systemctl: async () => "" }, canSandbox: async () => false };
  assert.equal(await breakCheck(["--base", "HEAD"], dependencies), 0);
  assert.match(said.join("\n"), /No bubblewrap sandbox can be made here: not tried, [^\n]*: src\/install\/place\.ts, src\/starts\.ts, src\/new\.ts\./);
  assert.match(said.join("\n"), /break-check: 0 faults/);
});
