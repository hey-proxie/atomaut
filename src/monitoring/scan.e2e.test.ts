/**
 * The journal scan reads a real child's output.
 */
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { SecretScan } from "./scan-program.ts";
import { scanJournal } from "./scan-program.ts";

const LINE_SEPARATOR = "\u{2028}";

/** `scanJournal` with the programs of `directory` first on `PATH`. */
async function scanWith(directory: string): Promise<SecretScan> {
  const path = replacePath(`${directory}:${process.env.PATH}`);
  try {
    return await scanJournal("-1h");
  } finally {
    process.env.PATH = path;
  }
}

/**
 * Sets `PATH` to `value`, and answers the `PATH` it replaced.
 * @param value the new `PATH`
 */
function replacePath(value: string): string | undefined {
  const previous = process.env.PATH;
  process.env.PATH = value;
  return previous;
}

test("a scan reads a message with a line separator as one line", async () => {
  const directory = temporaryDirectory("scan-lines-");
  const entry = JSON.stringify({ MESSAGE: `made${LINE_SEPARATOR}up` });
  writeFileSync(join(directory, "journalctl"), `#!/bin/sh\nprintf '%s\\n' '${entry}'\n`);
  chmodSync(join(directory, "journalctl"), 0o755);
  const scan = await scanWith(directory);
  assert.match(scan.report(), /^0 of 1 journal lines/);
});
