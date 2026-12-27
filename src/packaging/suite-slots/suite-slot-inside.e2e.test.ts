/**
 * A RUN BELOW A HOLDER IS INSIDE ITS SLOT (HEY-506), whatever its environment says: taking a second one, it could wait for its own parent. Each case uses a private slot
 * directory, never the host's.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { SLOT_ENV } from "../../suite-slots/suite-slot-record.ts";
import { environment, freshIn, killAll, until } from "../slot-ceiling/slot-ceiling.test.support.ts";

const HOLD = fileURLToPath(new URL("../../suite-slots/suite-slot-hold-program.ts", import.meta.url));

const scratch = temporaryDirectoryForFile("suite-inside-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

describe("a run below a holder is inside its slot", () => {
  const INNER = join(scratch, "inner.mjs");
  writeFileSync(INNER, `
import { writeFileSync } from "node:fs";
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(HOLD).href)};
import { runUnderSlot } from ${JSON.stringify(new URL("../../suite-slots/suite-slots-program.ts", import.meta.url).href)};
const [file, mode] = process.argv.slice(2);
if (mode === "holds") await holdSuiteSlot({ label: "inner", pollMs: 20 });
else await runUnderSlot({ command: "true", pollMs: 20, label: "inner" });
writeFileSync(file, process.env.${SLOT_ENV} ?? "unset");
`);
  const OUTER = join(scratch, "outer.mjs");
  writeFileSync(OUTER, `
import { spawnSync } from "node:child_process";
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(HOLD).href)};
const [holds, runs] = process.argv.slice(2);
await holdSuiteSlot({ label: "outer", pollMs: 20 });
await holdSuiteSlot({ label: "outer again", pollMs: 20 });
const env = { ...process.env, ${SLOT_ENV}: undefined };
spawnSync(process.execPath, [${JSON.stringify(INNER)}, holds, "holds"], { env, stdio: "ignore", timeout: 8000 });
spawnSync(process.execPath, [${JSON.stringify(INNER)}, runs, "runs"], { env, stdio: "ignore", timeout: 8000 });
`);
  const OTHER = join(scratch, "other.mjs");
  writeFileSync(OTHER, `
import { writeFileSync } from "node:fs";
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(HOLD).href)};
await holdSuiteSlot({ label: "other", pollMs: 20 });
writeFileSync(process.argv[2], "held");
setInterval(() => {}, 1000);
`);

  test("with its slot variable taken out, it takes no second slot and waits for none, though both are held", async () => {
    const directory = fresh("inner");
    const [held, holds, runs] = ["held", "holds", "runs"].map((name) => join(directory, name));
    started.push(spawn(process.execPath, [OTHER, held!], { env: environment(directory), stdio: "ignore" }));
    await until("the other run to hold a slot", () => existsSync(held!));
    const outer = spawn(process.execPath, [OUTER, holds!, runs!], { env: environment(directory), stdio: "ignore" });
    started.push(outer);
    await until("both inner runs to be done", () => existsSync(holds!) && existsSync(runs!));
    assert.equal(readFileSync(holds!, "utf8"), "1");
  });
});

