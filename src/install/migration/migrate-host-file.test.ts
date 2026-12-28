/** The host file migrations as the program `update-tool` starts (HEY-475), run in this process: its exit code and where its lines go. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { restoringHostName } from "../../update-tool/host-file-migration.test.support.ts";
import type { SaidLines } from "../../update-tool/host-file-migration.types.ts";
import { FORMAT_VERSION } from "./host-format.ts";
import { WORK_HOST } from "./host-shapes.test.support.ts";
import type { SayLine } from "./migrate-host-file.types.ts";
import { main } from "./migrate-host-file-program.ts";

/** Runs the program on a host file of `content`: its exit code, what it said and the file afterwards. `log` replaces where its lines go. */
async function ran(content: unknown, log?: SayLine) {
  const path = join(temporaryDirectory("migrate-host-file-"), "host.json");
  writeFileSync(path, `${JSON.stringify(content, null, 2)}\n`);
  const said: SaidLines = { log: [], error: [] };
  const out = { log: log ?? ((line: string) => { said.log.push(line); }), error: (line: string) => { said.error.push(line); } };
  const status = await restoringHostName(() => {
    process.env.ATOMAUT_HOST = path;
    return main({ out });
  });
  return { status, said, host: JSON.parse(readFileSync(path, "utf8")) };
}

test("HEY-475: the program migrates the file `ATOMAUT_HOST` names, says the line on stdout and exits 0", async () => {
  const { status, said, host } = await ran(WORK_HOST);
  assert.equal(status, 0);
  assert.equal(host.formatVersion, FORMAT_VERSION);
  assert.equal(said.log.length, 1);
  assert.match(said.log[0], /moved .*host\.json to format .*bak-format-1/);
  assert.deepEqual(said.error, []);
});

test("HEY-475: a file it cannot migrate is warned about on stderr and left, with exit 0", async () => {
  const { status, said, host } = await ran({ formatVersion: "two" });
  assert.equal(status, 0);
  assert.deepEqual(host, { formatVersion: "two" });
  assert.match(said.error.join("\n"), /was not migrated: formatVersion .* is not a whole number/);
});

test("HEY-475: a program that fails says why on stderr and exits 1", async () => {
  const { status, said } = await ran(WORK_HOST, () => { throw new Error("stdout is closed"); });
  assert.equal(status, 1);
  assert.deepEqual(said.error, ["stdout is closed"]);
});
