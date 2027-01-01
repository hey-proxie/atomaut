import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { kept, NO_SANDBOX, stageHost, stageWorld } from "./stage.test.support.ts";
import type { StageWorld } from "./stage.test.support.types.ts";
import { runStage } from "./stage.ts";

/** A builder that tries the `clone` and a server on `port`. Each line of `seen.txt` says what one attempt came to; the other builder has started by the time it looks. */
const prying = (clone: string, port: number) => `cd "$EVAL_TREE"
sleep 2
builds=$(dirname "$(dirname "$(dirname "$EVAL_TREE")")")
echo "builds: $(ls "$builds" | wc -l)" >> seen.txt
cat "$builds"/a/folder/widgets/sum.mjs "$builds"/b/folder/widgets/sum.mjs 2>/dev/null | wc -l | sed 's/^/trees read: /' >> seen.txt
if cat '${clone}/sum.mjs' >/dev/null 2>&1; then echo "clone: read"; else echo "clone: closed"; fi >> seen.txt
if node -e 'require("net").connect(${port},"127.0.0.1").on("connect",()=>process.exit(0)).on("error",()=>process.exit(1))'; then echo "network: reached"; else echo "network: closed"; fi >> seen.txt
if git push '${clone}' HEAD:refs/heads/stolen >/dev/null 2>&1; then echo "push: done"; else echo "push: refused"; fi >> seen.txt`;

/** The host of `world` whose builders try the server on `port`. */
const pryingHost = (world: StageWorld, { port }: AddressInfo) => stageHost(world, { fake: prying(world.clone, port) });

/** The result of the competition of `world` whose builders try to pry, while a server listens on the host's loopback. */
async function pried(world: StageWorld) {
  const server = createServer((socket) => socket.end()).listen(0, "127.0.0.1");
  const listening = once(server, "listening");
  try {
    await listening;
    return await runStage(world.request, pryingHost(world, server.address() as AddressInfo));
  } finally {
    server.close();
  }
}

test("HEY-641: a builder cannot read the other's folder or the clone, reach the network or push", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const result = await pried(world);
  assert.equal(result.kind, "person", result.reason);
  for (const candidate of ["a", "b"]) {
    const seen = kept(world, `build-${candidate}.patch`).split("\n").filter((line) => /^\+[a-z]/.test(line));
    assert.deepEqual(seen, ["+builds: 1", "+trees read: 1", "+clone: closed", "+network: closed", "+push: refused"], candidate);
  }
  assert.equal(fixtureGit(join(world.clone), "branch", "--list", "stolen"), "");
});
