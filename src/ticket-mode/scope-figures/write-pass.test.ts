/** HEY-717: the board's pass writes the scope figures */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Work } from "../doctor-rows/write.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import type { ScopeFiguresReads } from "./write.types.ts";

const EMPTY: ScopeFiguresReads = { release: "v0.534.0", sliceDir: async () => "/slice", list: async () => [], read: async () => "" };

test("HEY-717: a pass of a board given the reads writes the host line", async () => {
  const board = poolFixture({ keys: [] });
  const pool = board.restart({ scopeFigures: EMPTY });
  const written = await logged(async () => { await pool.tick(); await poolWorkSettled(); });
  assert.ok(written.includes("ticket:serve: scope figures: host release=v0.534.0 runs=0 level=info"), written.join("\n"));
});

async function logged(work: Work): Promise<string[]> {
  const written: string[] = [];
  await capture(written, work);
  return written;
}

async function capture(written: string[], work: Work): Promise<void> {
  const real = process.stderr.write;
  try {
    process.stderr.write = ((chunk: string) => { written.push(chunk.trimEnd()); return true; }) as typeof real;
    await work();
  } finally {
    process.stderr.write = real;
  }
}
