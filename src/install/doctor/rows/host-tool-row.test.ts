// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the row over a home of the test's own; no program or network
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { installedHome } from "../../tool-copy/host-tool.test.support.ts";
import { dependencies } from "../fake-machine-fixture.ts";
import { hostToolChecks } from "./host-tool-row.ts";

const rows = (home: string, host: Record<string, unknown>) => hostToolChecks(dependencies({
  home, env: {}, readFile: (path) => (path.endsWith("host.json") ? JSON.stringify(host) : readFileSync(path, "utf8")),
}));
const row = (home: string, tool: string) => rows(home, { tool })[0];

test("an older checkout fails, naming both versions and the command that mends it (HEY-400)", () => {
  const { home, checkout, link } = installedHome();
  const failed = row(home, checkout);
  assert.deepEqual([failed.name, failed.ok], ["host file tool", false]);
  assert.equal(failed.detail, `host.json's \`tool\` is ${checkout}, which is v0.277.0, and the installed version is v0.468.3 at ${link}: the gh wrapper mints App tokens with the copy \`tool\` names`);
  assert.equal(failed.fix, "run `atomaut tool:check --fix`, which sets `tool` to the link and rewrites the gh wrapper, and nothing else");
});

test("the link passes, by its own path or through a linked home (HEY-400)", () => {
  const { home, link, linkedHome } = installedHome();
  assert.deepEqual([row(home, link).ok, row(home, linkedHome).ok], [true, true]);
});

test("a version folder fails though it is the installed one, and a folder that is gone fails with no version (HEY-400)", () => {
  const { home, version } = installedHome();
  assert.equal(row(home, version).ok, false);
  const gone = row(home, join(home, "gone"));
  assert.equal(gone.ok, false);
  assert.match(gone.detail, /gone, whose version cannot be read, and the installed version is v0\.468\.3 at /);
});

test("a host with no installed version passes, and one that names no `tool` has no row (HEY-400)", () => {
  const bare = temporaryDirectory("host-tool-bare-");
  assert.deepEqual([row(bare, "/somewhere").ok, row(bare, "/somewhere").name], [true, "host file tool"]);
  assert.deepEqual(rows(installedHome().home, {}), []);
});
