/**
 * What of the host a sandbox is given to read. No program is started here.
 */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Wall } from "./run.types.ts";
import { toolchainOf, walled } from "./wall.ts";

test("an installation of Node that holds the home or the state directory is not read whole, only its bin", () => {
  const prefix = realpathSync(temporaryDirectory("atomaut-test-wall-"));
  const node = join(prefix, "bin", "node");
  mkdirSync(join(prefix, "bin"));
  writeFileSync(node, "");
  const readOf = (hidden: string) => toolchainOf({ COREPACK_HOME: join(prefix, "none") }, [hidden], node).readable;
  assert.deepEqual([readOf(join(prefix, "state")), readOf("/elsewhere")], [[join(prefix, "bin")], [prefix]]);
});

const hostsBoundIn = (wall: Wall): string => {
  const words = walled(wall, ["true"]);
  return words.filter((_word, at) => words[at + 1] === "/etc/hosts" || words[at + 2] === "/etc/hosts").join(" ");
};

test("a sandbox with no network finds its own loopback by name, and one with the network reads the host's names", () => {
  const wall: Wall = { writable: "/w", readable: [], environment: {}, cwd: "/w" };
  assert.match(hostsBoundIn(wall), /^--ro-bind .*\/loopback-hosts$/);
  assert.doesNotMatch(hostsBoundIn({ ...wall, network: true }), /loopback-hosts/);
});
