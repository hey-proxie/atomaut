// @ts-check
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createLedger } from "../ledger/ledger.ts";
import { defaultLedgerPath } from "../ledger/state.ts";
import { clock, MESSAGE, TRACKER, world } from "./watch-list.test.support.ts";
import type { CliPlace, RunOptions } from "./watch-list.types.ts";
import { main } from "./watch-list-program.ts";

describe("chairman:watch as a command", () => {

  test("add, list and remove, each exit 0, with the ledger as the only memory between the three calls", async () => {
    const here = place();
    const added = await run(here, ["add", "pr", "3333", `--message=${MESSAGE}`]);
    assert.deepEqual([added.code, added.err], [0, []]);
    assert.match(added.out[0], /watching PR #3333/);
    const listed = await run(here, ["list"]);
    assert.match(listed.out[0], /^pr:3333\tPR #3333\tsince 2026-10-04T12:00:00.000Z\tmessage 45$/);
    assert.deepEqual(listed.asked, [], "listing reads the ledger and asks nobody");
    const removedAgain = await run(here, ["remove", "pr", "3333"]);
    assert.equal(removedAgain.code, 0);
    const listedAgain = await run(here, ["list"]);
    assert.deepEqual(listedAgain.out, ["nothing is being watched"]);
  });

  test("a refusal exits 2 and says so on stderr: an unknown ref, an unreadable thing, no ref, a missing id", async () => {
    const here = place();
    const unknownRef = await run(here, ["add", "pr", "3333", "--message=999"]);
    assert.equal(unknownRef.code, 2);
    assert.match(unknownRef.err[0], /^chairman:watch: no message from the chairman with ref 999/);
    const unknownAddress = await run(here, ["add", "pr", "4040", `--message=${MESSAGE}`]);
    assert.equal(unknownAddress.code, 2);
    const noRef = await run(here, ["add", "pr", "3333"]);
    assert.equal(noRef.code, 2);
    const noId = await run(here, ["add", "pr", `--message=${MESSAGE}`]);
    assert.equal(noId.code, 2);
    const listedAfter = await run(here, ["list"]);
    assert.deepEqual(listedAfter.out, ["nothing is being watched"], "none of the four wrote a watch");
  });

  test("every command that cannot start exits 2: messaging off, no declared account, an unknown verb or flag", async () => {
    const good = ["add", "pr", "3333", `--message=${MESSAGE}`];
    const cases = ([
      ["messaging off", good, { messaging: false }], ["no declared account", good, { env: {} }],
      ["an unknown verb", ["frobnicate"], {}], ["an unknown flag", [...good, "--force"], {}],
    ]);
    for (const [name, argv, options] of cases) await assertCannotStart(name, argv, options);
  });
});

async function assertCannotStart(name: string, argv: string[], options: object) {
  const result = await run(place(), argv, options);
  assert.equal(result.code, 2, name);
  assert.deepEqual(result.asked, [], `${name}: nothing was read`);
}

async function run({ home, root }: CliPlace, argv: string[], { messaging = true, env: environment = { GH_CONFIG_DIR: "/home/agent/workers/gh" }, states = { "pr:3333": "open" } }: RunOptions = {}) {
  const messagingKey = { provider: "telegram", tokenFile: "~/.config/agent-org/token", chairmanFile: "~/.config/agent-org/chairman.json" };
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ tracker: [{ key: "", repo: TRACKER }], ...(messaging && { messaging: messagingKey }) }));
  const [out, error] = [([]), ([])];
  const fixture = world(states);
  const code = await main(argv, { root, home, env: environment, now: clock, readers: fixture.readers, out: (line) => { out.push(line); }, err: (line) => { error.push(line); } });
  return { code, out, err: error, asked: fixture.asked };
}

function place(): CliPlace {
  const base = temporaryDirectory("watch-cli-");
  const [root, home] = [join(base, "root"), join(base, "home")];
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  createLedger({ path: defaultLedgerPath(home, {}), now: clock }).append({ direction: "in", origin: "converse", messageRef: MESSAGE, updateId: 1 });
  return { root, home };
}
