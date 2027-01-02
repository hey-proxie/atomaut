/**
 * HEY-678: how many changed files a checkout is compared by, with git answered by the test: comparing 150 files starts hundreds of programs.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { readContent } from "./reviewed-content.ts";
import type { GitRun } from "./reviewed-content.types.ts";

/** A run's ticket folder with one checkout under its worktree root. */
function ticketWithCheckout(): string {
  const root = temporaryDirectory("reviewed-content-");
  const ticket = join(root, "tickets", "HEY-1");
  mkdirSync(ticket, { recursive: true });
  mkdirSync(join(root, "trees", "HEY-1", "web", ".git"), { recursive: true });
  writeFileSync(join(ticket, "search-roots.json"), JSON.stringify({ worktreeRoot: join(root, "trees") }));
  return ticket;
}

/** A git whose checkout has `count` changed files and a clean working tree. */
const gitWith = (count: number): GitRun => (_folder, commandArguments) => {
  if (commandArguments.includes("--raw")) return Array.from({ length: count }, (_, at) => `:100644 100644 a b M\0many/${at}.ts\0`).join("");
  if (commandArguments.includes("HEAD^{tree}")) return "commit\ntree\nwork\n";
  if (commandArguments.includes("--git-path")) return "index\n";
  return commandArguments[0] === "write-tree" ? "tree\n" : "";
};

test("HEY-678: a checkout of as many changed files as the gate compares is read, and one of more is not", () => {
  const ticket = ticketWithCheckout();
  const [compared] = Object.values(readContent(ticket, gitWith(150)) ?? {});
  assert.equal(Object.keys(compared?.head ?? {}).length, 150);
  assert.equal(readContent(ticket, gitWith(151)), null);
});
