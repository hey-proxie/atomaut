/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("A11-292: the doctor and onboard import on a machine where no project resolves, so the doctor can still say so", () => {
  const imports = ["doctor.ts", "onboard.ts"].map((file) => `await import(${JSON.stringify(new URL(`../${file}`, import.meta.url).href)});`);
  const imported = spawnSync(process.execPath, ["--input-type=module", "-e", imports.join("")],
    { env: { PATH: process.env.PATH ?? "", HOME: "/nonexistent", ATOMAUT_HOST: "/nonexistent/host.json" }, encoding: "utf8", cwd: "/" });
  assert.equal(imported.status, 0, imported.stderr.split("\n").find((line) => /Error|REFUSED/.test(line)) ?? imported.stderr);
});
