/** What the home checkout's unit cases cannot show: a module imported where no project is, and `host:install`'s reading of a real checkout, which `host-units.test.ts` answers in process. */
const HOST_ENV = "ATOMAUT_HOST";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { projectUnitsLine } from "../host-units/host-check/host-check-report.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";


test("the leak scan's patterns import in a tree that holds no project and no project-config: `gate` scans BEFORE any project exists", () => {
  const directory = temporaryDirectory("leak-patterns-");
  copyFileSync(fileURLToPath(new URL("../lib/guards/generic-leak-patterns.ts", import.meta.url)), join(directory, "generic-leak-patterns.ts"));
  const environment = { ...process.env };
  Reflect.deleteProperty(environment, HOST_ENV);
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `const { GENERIC_LEAK_PATTERNS } = await import(${JSON.stringify(join(directory, "generic-leak-patterns.ts"))}); console.log(GENERIC_LEAK_PATTERNS.length);`],
    { env: environment, encoding: "utf8", timeout: 30_000 });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout.trim(), "2");
});

test("the project units line names the checkout and the short HEAD real git answers with", () => {
  const tool = fileURLToPath(new URL("../..", import.meta.url));
  assert.match(projectUnitsLine(tool), /^project units read from \S+ @ [0-9a-f]{7,12}, \d+ files\n$/);
});
