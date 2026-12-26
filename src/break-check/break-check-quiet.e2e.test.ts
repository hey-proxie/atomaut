// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every run is of a made-up repository's own small runner; the only scopes ended are the ones these tests start
/** HEY-439: what `break-check` answers without running a test: a change with nothing to try, and arguments it cannot use */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { repository } from "./break-check.e2e.test.support.ts";
import type { Files } from "./break-check.e2e.test.types.ts";
import { breakCheck } from "./command.ts";

test("HEY-439: a change of only types, comments or a moved file asks for no copy, share or test run", async () => {
  const value = "export const value = (given: number): number => given + 1;\n";
  const changes: Files[] = [
    { "src/value.ts": "export const value = (given: number | bigint): unknown => (given as number) + 1;\n" },
    { "src/value.ts": `// said\n${value}` },
  ];
  const typesAndComments = changes.map((changed) => repository({ "src/value.ts": value }, changed));
  const moved = repository({ "src/value.ts": value }, {});
  fixtureGit(moved, "mv", "src/value.ts", "src/moved.ts");
  for (const root of [...typesAndComments, moved]) await assertNothingAsked(root);
});

/** Run break-check in `root` and check that it has nothing to try and asks for nothing. */
async function assertNothingAsked(root: string): Promise<void> {
  const lines: string[] = [];
  const unasked = (): never => assert.fail("nothing is asked for");
  const print = (text: string): void => void lines.push(text);
  const dependencies = { cwd: root, environment: {}, print, complain: unasked, canScope: unasked, control: { systemctl: unasked } };
  assert.equal(await breakCheck(["--base", "HEAD"], dependencies), 0);
  assert.deepEqual(lines, ["break-check: no fault to try in what changed since HEAD, so nothing was run."]);
}

test("HEY-439: wrong arguments, no merge base and no selector exit 2", async () => {
  const root = repository({ "src/value.ts": "export const value = 1;\n" }, { "src/value.ts": "export const value = 2;\n" });
  const said: string[] = [];
  const complain = (text: string): void => void said.push(text);
  const dependencies = { cwd: root, environment: {}, print: complain, complain, canScope: async () => false, control: { systemctl: async () => "" } };
  assert.equal(await breakCheck(["--minutes", "0"], dependencies), 2);
  assert.equal(await breakCheck(["--base", "no-such-ref"], dependencies), 2);
  assert.equal(await breakCheck(["--base", "HEAD", "--selector", "none.ts"], dependencies), 2);
  assert.match(said.join("\n"), /--minutes must be a number above 0[\s\S]*no merge base with no-such-ref[\s\S]*none\.ts is missing/);
});
