/** HEY-497: a release's deploy is the time of the tool's `current` link, sent only when the link names the version the board runs */
import assert from "node:assert/strict";
import { lutimesSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { deployOf } from "./deploy-time.ts";

const WHEN = 1_798_000_000;

/** A tool directory with `versions/v1.2.3` and `v1.2.2`, whose `current` names `named` and was made at `WHEN`. */
function tool(named: string): string {
  const directory = temporaryDirectory("tool-");
  for (const version of ["v1.2.2", "v1.2.3"]) mkdirSync(join(directory, "versions", version), { recursive: true });
  symlinkSync(join("versions", named), join(directory, "current"), "dir");
  lutimesSync(join(directory, "current"), WHEN, WHEN);
  return directory;
}

const folderOf = (directory: string): string => join(directory, "versions", "v1.2.3");

test("the deploy of the version the board runs is the time of the current link", async () => {
  const folder = folderOf(tool("v1.2.3"));
  assert.deepEqual(await deployOf(folder), { version: "v1.2.3", at: WHEN * 1000 });
});

test("a board of another version than current's, or of a checkout, has no deploy", async () => {
  const behind = folderOf(tool("v1.2.2"));
  const checkout = temporaryDirectory("checkout-");
  assert.equal(await deployOf(behind), null);
  assert.equal(await deployOf(checkout), null);
});
