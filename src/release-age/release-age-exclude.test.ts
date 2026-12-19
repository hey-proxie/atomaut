// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads the two committed pnpm-workspace.yaml files; no network
/** HEY-208: the repository exempts exactly our own `@hey-proxie/*` scope from the release-age window, and pnpm cannot widen the list unseen. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";

const workspace = (path: string): Record<string, unknown> => parse(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")) as Record<string, unknown>;

test("the root and ui/ workspace files exempt exactly @hey-proxie/*, which pnpm 12's own appended entries would break", () => {
  assert.deepEqual(workspace("pnpm-workspace.yaml").minimumReleaseAgeExclude, ["@hey-proxie/*"]);
  assert.deepEqual(workspace("ui/pnpm-workspace.yaml").minimumReleaseAgeExclude, ["@hey-proxie/*"]);
});

test("the root workspace file lists only the root, and ui/'s has no packages key, so each stays a project of its own", () => {
  assert.deepEqual(workspace("pnpm-workspace.yaml").packages, ["."]);
  assert.ok(!("packages" in workspace("ui/pnpm-workspace.yaml")));
});

test("SECURITY.md says why our own scope is exempt", () => {
  assert.match(readFileSync(new URL("../../SECURITY.md", import.meta.url), "utf8"), /`@hey-proxie\/\*` scope are exempt.*trusted publishing.*provenance/);
});
