// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the downloads go to a static server on 127.0.0.1 that this file starts (`fixtures/release-server.ts`); nothing reaches GitHub
/**
 * THE CONTRACT of the release downloads' stand-in: one list of cases, run against the real `curl`, `tar` and static server and against `release-server-memory.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { publishUiAsset, startReleaseServer } from "../fixtures/release-server.ts";
import { memoryExec, publishMemoryUiAsset, startMemoryReleaseServer } from "./release-server-memory.ts";
import type { UiSource } from "./ui-asset.ts";

type World = { exec: UiSource["exec"]; publish: typeof publishUiAsset; serve: typeof startReleaseServer };

const worlds: [string, World][] = [
  ["real", { exec: execFileSync, publish: publishUiAsset, serve: startReleaseServer }],
  ["memory", { exec: memoryExec, publish: publishMemoryUiAsset, serve: startMemoryReleaseServer }],
];

for (const [name, world] of worlds) contractCases(name, world);

function contractCases(name: string, world: World): void {
  test(`${name}: curl prints 200 and writes the body, 404 for what is not there, and /dev/null takes a body`, async () => {
    const { root, curl, asset, published, server } = await serving(world);
    const got = join(root, "got");
    assert.deepEqual([curl(asset, got), curl(`${asset}.sha256`, "/dev/null"), curl(`${asset}.none`, join(root, "none"))], ["200", "200", "404"]);
    assert.deepEqual(readFileSync(got), readFileSync(published.tarball));
    assert.equal(server.requests().length, 3);
  });
  test(`${name}: curl fails with its own words where nothing listens`, async () => {
    const { root, curl } = await serving(world);
    assert.throws(() => curl("http://127.0.0.1:1/dl/a", join(root, "got")), (err: { stderr?: unknown }) => /[Cc]onnect/.test(String(err.stderr)));
  });
  test(`${name}: tar unpacks a published tarball, and fails with its stderr on what is none`, async () => {
    const { root, published } = await serving(world);
    const [out, garbage] = [join(root, "out"), join(root, "garbage")];
    mkdirSync(out);
    writeFileSync(garbage, "not a tarball\n");
    world.exec("tar", ["-xzf", published.tarball, "-C", out], { stdio: ["ignore", "pipe", "pipe"] });
    assert.equal(existsSync(join(out, "index.html")), true);
    assert.throws(() => world.exec("tar", ["-xzf", garbage, "-C", out], { stdio: ["ignore", "pipe", "pipe"] }), (err: { stderr?: unknown }) => String(err.stderr).includes("tar"));
  });
}

/** A server holding v0.5.0's build, made and served by `world`, and how to ask it: `curl` as the update calls it, answering what it prints. */
async function serving(world: World) {
  const { publish, serve, exec } = world;
  const root = tmpDir("release-contract-");
  const dist = join(root, "dist");
  mkdirSync(dist);
  writeFileSync(join(dist, "index.html"), "<title>five</title>\n");
  const server = await serve(join(root, "releases"));
  const published = publish(server.root, "v0.5.0", dist);
  const curl = (url: string, file: string): string => String(exec("curl", ["-sSL", "--retry", "3", "-o", file, "-w", "%{http_code}", url], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })).trim();
  return { root, server, published, curl, asset: `${server.url}/v0.5.0/atomaut-ui-v0.5.0.tar.gz` };
}
