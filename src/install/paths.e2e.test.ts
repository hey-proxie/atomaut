// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every file is in a temporary HOME, and the one child process is `node` running `ticket:remote-info` with an empty environment
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { boardKey, boardKeyPath } from "../ticket-mode/remote-access/board-key.ts";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin.ts");
/**
 * `atomaut ticket:remote-info` as a non-interactive ssh runs it: HOME and nothing else that names atomaut.
 * @param home the temporary home folder the program runs in
 */
const remoteInfo = (home: string) => spawnSync(process.execPath, [BIN, "ticket:remote-info"], {
  encoding: "utf8", env: { HOME: home, PATH: dirname(process.execPath) }, stdio: ["ignore", "pipe", "pipe"],
});

test("ticket:remote-info with an empty environment reads the host file onboard recorded, not ~/.atomaut/host.json", () => {
  const home = temporaryDirectory("host-file-");
  const stateDirectory = join(home, "state");
  const hostFile = join(home, "repos", "witness", ".agent-org", "host.json");
  mkdirSync(dirname(hostFile), { recursive: true });
  writeFileSync(hostFile, JSON.stringify({ clones: { a: home }, stateDir: stateDirectory, tickets: { port: 4999 } }));
  boardKey(boardKeyPath(stateDirectory));
  const before = remoteInfo(home);
  assert.equal(before.status, 1, "positive control: with no record, it reads the default and refuses");
  assert.match(before.stderr, /\.atomaut\/host\.json, which cannot be read/);
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "host-file"), `${hostFile}\n`);
  const after = remoteInfo(home);
  assert.equal(after.status, 0, after.stderr);
  assert.equal(JSON.parse(after.stdout).port, 4999);
});
