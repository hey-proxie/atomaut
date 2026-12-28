/**
 * HEY-531: a test worker can die of SIGTRAP in V8's collection of WebAssembly code (nodejs/node#66366), so the suite's config turns that collection off.
 * V8 flags cannot be read back, and nothing here can make the race happen, so this reads what the live worker was started with.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { defineToolchainConfig } from "@hey-proxie/toolchain/rstest-config";

import { present } from "../lib/present.ts";

const CONFIG_PATH = fileURLToPath(new URL("../../scripts/rstest/rstest.config.ts", import.meta.url));
const isOwnConfig = process.env.NODE_OPTIONS?.includes("test-host/offline-fetch-preload.ts") === true;
const notOwnConfig = isOwnConfig ? undefined : "this run is not agent-org's own rstest config, whose setup preloads the offline fetch";
const liveSkip = existsSync(CONFIG_PATH) ? notOwnConfig : "scripts/rstest/rstest.config.ts is not laid out beside this file";

test("LIVE: this worker runs without V8's WebAssembly code collection, and still loads the toolchain's hook", { skip: liveSkip }, () => {
  assert.ok(process.execArgv.includes("--no-wasm-code-gc"), process.execArgv.join(" "));
  const hook = process.execArgv.findIndex((argument) => argument.endsWith("register-node-test-alias.mjs"));
  assert.equal(process.execArgv[hook - 1], "--import", process.execArgv.join(" "));
});

test("the flag is added to the toolchain's pool, whose type and worker cap stay", { skip: liveSkip }, async () => {
  const { default: config } = await import(pathToFileURL(CONFIG_PATH).href);
  const { pool } = defineToolchainConfig({ root: fileURLToPath(new URL("../../", import.meta.url)), include: [] });
  assert.ok(typeof pool === "object");
  assert.deepEqual(config.pool, { ...pool, execArgv: [...present(pool.execArgv, "the exec arguments of the toolchain pool"), "--no-wasm-code-gc"] });
});
