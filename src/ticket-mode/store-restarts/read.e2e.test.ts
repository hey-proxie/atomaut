/** HEY-511: the live reads run `docker` and `journalctl` from the path, and read what they print */
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { log } from "../pool/pool-state.ts";
import { liveSeams } from "./read.ts";

const PATH_BEFORE = process.env.PATH;

afterEach(() => void (process.env.PATH = PATH_BEFORE));

/** A directory first on the path with a stand-in of each program, each of which runs `body`; the path is put back after each test. */
function programs(body: string): void {
  const directory = temporaryDirectory("store-reads-");
  for (const name of ["docker", "journalctl"]) standIn(join(directory, name), body);
  process.env.PATH = `${directory}${delimiter}${PATH_BEFORE}`;
}

/** A stand-in program at `path` that runs `body`. */
function standIn(path: string, body: string): void {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
}

test("each program is given the arguments, and what it prints is the answer", async () => {
  programs('echo "$@"');
  assert.equal(await liveSeams.docker(["ps", "--all"]), "ps --all\n");
  assert.equal(await liveSeams.journal(["-k", "--no-pager"]), "-k --no-pager\n");
});

test("a failed program throws what it said, and a journal with no match is empty", async () => {
  programs('if [ "$1" = silent ]; then exit 1; fi\necho refused >&2\nexit 1');
  await assert.rejects(liveSeams.docker(["ps"]), /^Error: refused$/);
  await assert.rejects(liveSeams.journal(["-k"]), /^Error: refused$/);
  assert.equal(await liveSeams.journal(["silent"]), "");
});

test("the store's file is the installer's, in the user's home, and lines go to the board's log", () => {
  assert.equal(liveSeams.composeFile, join(homedir(), ".local/share/atomaut-monitoring/compose.yaml"));
  assert.equal(liveSeams.say, log);
});

test("a program that fails saying nothing is thrown in the words of its failure", async () => {
  programs("exit 3");
  await assert.rejects(liveSeams.docker(["ps"]), /Command failed: docker ps/);
});
