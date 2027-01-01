/** HEY-690: the settings are the host file's as it says them now, and the last good ones while it cannot be read */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { publishLineFigures } from "./figures.ts";
import { refreshLine } from "./live.ts";

/** A pool context whose host file holds `tickets`, and one that writes another text over it. */
async function configured(tickets: Record<string, unknown>) {
  const hostFile = join(temporaryDirectory("host-file-"), "host.json");
  writeFileSync(hostFile, JSON.stringify({ tickets }));
  const made = poolFixture({ keys: [], tickets: { monitoring: { metrics: "http://127.0.0.1:1" } } });
  const context = newPoolContext(made.store, made.deps({ hostFile }));
  await refreshLine(context);
  return { context, overwrite: (text: string) => writeFileSync(hostFile, text) };
}

test("HEY-690: a host file that stops being readable keeps the last settings, and is said once", async () => {
  const { context, overwrite } = await configured({ githubLineMinutes: 40 });
  overwrite("{");
  const said = await boardLogOf(async () => {
    const { minutes } = await refreshLine(context);
    assert.equal(minutes, 40);
    await refreshLine(context);
  });
  assert.equal(said.filter((line) => line.includes("was not read for the line for GitHub")).length, 1);
});

test("HEY-690: before any reading no figures are sent, and nothing is said", async () => {
  const { context } = await configured({});
  assert.deepEqual(await boardLogOf(() => publishLineFigures(context)), []);
});
