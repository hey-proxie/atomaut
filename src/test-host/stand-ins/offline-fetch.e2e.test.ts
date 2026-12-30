/**
 * The suite's `fetch` stays off the network (`offline-fetch.ts`). The library is read with a fake real `fetch`. The LIVE tests read this worker's own
 * `fetch` and a Node process started from it, because "every test is offline" is a claim about the config and the setup, which no unit test makes.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import https from "node:https";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { OfflineSetupConfig } from "./offline-fetch.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const CONFIG_PATH = join(REPO, "scripts", "rstest", "rstest.config.ts");
const loaded = existsSync(CONFIG_PATH) ? await import(pathToFileURL(CONFIG_PATH).href) : undefined;
const config: OfflineSetupConfig | undefined = loaded?.default;
const liveSkip = config === undefined ? "scripts/rstest/rstest.config.ts is not laid out beside this file"
  : (process.env.NODE_OPTIONS?.includes("test-host/offline-fetch-preload.ts") ? undefined : "this run is not agent-org's own rstest config, whose setup preloads the offline fetch");

test("LIVE: the config runs the offline setup after the private TMPDIR, this worker's fetch is offline, and so is a Node process it starts",
  { skip: liveSkip }, async () => {
    const setup = config?.setupFiles ?? [];
    assert.deepEqual(setup.slice(setup.indexOf("src/test-host/private-temporary-setup.ts")).slice(0, 2), ["src/test-host/private-temporary-setup.ts", "src/test-host/offline-setup.ts"]);
    await assert.rejects(fetch("https://example.com/"), /fetch failed/);
    const child = spawnSync(process.execPath, ["-e", "fetch('https://example.com/').then(() => console.log('reached'), (e) => console.log(e.cause.message))"], { encoding: "utf8" });
    assert.equal(child.stdout.trim(), "the network is off in tests: https://example.com/", child.stderr);
  });

/** What a `get` for `url` fails with. */
const failureOf = (url: string): Promise<string> => new Promise((done) => {
  https.get(url, () => done("answered")).on("error", (error) => done(error.message));
});

test("LIVE: this worker's node:https is offline too, which the board's Linear client sends its calls with (HEY-539)", { skip: liveSkip }, async () => {
  assert.equal(await failureOf("https://example.com/"), "the network is off in tests: example.com");
});
