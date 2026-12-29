/** HEY-577: a `ui:test` run that is ended names each file with no result, one that never started too: rstest does not hand a root config's plugins to its `projects`, so each project has the toolchain's. */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { UI_ROOT } from "../site.ts";
import type { Ended } from "./unfinished-files.e2e.types.ts";

const RSTEST = `${UI_ROOT}node_modules/@rstest/core/bin/rstest.js`;
const FIXTURE_CONFIG = fileURLToPath(new URL("fixture/rstest.config.ts", import.meta.url));

describe("a run of two projects that is ended", () => {
  const scratch = mkdtempSync(join(tmpdir(), "unfinished-files-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  it("names the file that was running and the one that had not started", async () => {
    const { status, said } = await endedOnceStarted(join(scratch, "started"));
    expect(status).not.toBe(0);
    expect(said).toMatch(/VERDICT fail: 2 of 2 files have no result: test\/unfinished-files\/fixture\/components\.fixture\.ts, test\/unfinished-files\/fixture\/node\.fixture\.ts, ended by SIGTERM/);
  });
});

/** Run the fixture config, send it `SIGTERM` once a file has written `started`, and answer how it ended and what it printed. */
async function endedOnceStarted(started: string): Promise<Ended> {
  const run = spawn(process.execPath, [RSTEST, "run", "--config", FIXTURE_CONFIG], { cwd: UI_ROOT, env: { ...process.env, UNFINISHED_STARTED: started }, stdio: ["ignore", "pipe", "pipe"] });
  onTestFinished(() => void run.kill("SIGKILL"));
  let said = "";
  for (const stream of [run.stdout, run.stderr]) stream.on("data", (chunk) => { said += String(chunk); });
  const closed = new Promise<number | null>((done) => run.once("close", done));
  await expect.poll(() => existsSync(started), { timeout: 20_000 }).toBe(true);
  run.kill("SIGTERM");
  return { status: await closed, said };
}
