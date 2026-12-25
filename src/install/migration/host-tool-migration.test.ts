// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a home of the test's own; no program or network
import { test } from "node:test";
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { installedHome, toolFolder } from "../tool-copy/host-tool.test.support.ts";
import { moveToolToLink } from "./host-tool-migration.ts";

const file = (tool?: string): string => `{\n  "tool": ${JSON.stringify(tool)},\n  "mode": "org"\n}\n`;

test("an old checkout becomes the link, and every other byte stays (HEY-400)", async () => {
  const { checkout, link } = installedHome();
  assert.deepEqual(await moveToolToLink(file(checkout), link), { kind: "changed", text: file(link) });
});

test("the link, also through a linked home, a host with no link and one with no `tool` are left (HEY-400)", async () => {
  const { checkout, link, linkedHome } = installedHome();
  const cases = [[file(link), link], [file(linkedHome), link], [file(checkout), null], ["{}", link]] as const;
  const changes = await Promise.all(cases.map(([text, at]) => moveToolToLink(text, at)));
  assert.deepEqual(changes, cases.map(() => ({ kind: "unchanged" })));
});

test("a link the host file may not name is refused, so the file stays readable (HEY-400)", async () => {
  const { home, checkout } = installedHome();
  const version = toolFolder(join(home, "with space", "versions", "v0.468.3"), "0.468.3");
  const link = join(home, "with space", "current");
  symlinkSync(version, link);
  const moved = await moveToolToLink(file(checkout), link);
  assert.equal(moved.kind, "refused");
});
