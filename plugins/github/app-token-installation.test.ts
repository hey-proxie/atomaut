// @ts-check
/**
 * Where an App is installed (HEY-8), asked with its JWT by the minter for doctor's rows. The GitHub API is a recorder, so nothing reaches the network, and the key is one the test makes.
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import type { Fetch } from "./app-token/github-api.types.ts";
import type { GithubCall, GithubFailure } from "./app-token-installation.types.ts";
import { main } from "./app-token-program.ts";
import { errorsDuring, stdoutDuring } from "./output-capture.test.support.ts";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const NOW = 1_800_000_000;

/** A GitHub where the App `atom-bot` is installed on the organisation `acme` and on its repository `acme/app`, and nowhere else. `options` may name a status that answers every other question. */
function githubWithOneInstallation(options: GithubFailure = {}) {
  const calls: GithubCall[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, method: init.method });
    const path = new URL(url).pathname;
    if (path === "/app") return reply(200, { slug: "atom-bot" });
    if (options.status !== undefined) return reply(options.status, { message: "nope" });
    if (path === "/orgs/acme/installation") return reply(200, { id: 7, permissions: { organization_projects: "write" } });
    if (path === "/repos/acme/app/installation") return reply(200, { id: 7, suspended_at: null });
    if (path === "/repos/acme/paused/installation") return reply(200, { id: 7, suspended_at: "2026-12-01T00:00:00Z" });
    return reply(404, { message: "Not Found" });
  };
  return { fetch, calls };
}

function reply(status: number, body: unknown) {
  return { status, text: async () => JSON.stringify(body) };
}

/** The environment doctor runs the minter in, with a key written to a folder of the test's own. */
function appEnvironment() {
  const keyPath = join(temporaryDirectory("app-token-installed-"), "scheduler.pem");
  writeFileSync(keyPath, privateKey);
  return { A11Y_APP_ID: "123456", A11Y_APP_KEY_PATH: keyPath };
}

test("HEY-8: `app-token.ts installation <role> <org>` prints the installation there, or null when GitHub answers 404, with the App's slug", async () => {
  const api = githubWithOneInstallation();
  const environment = appEnvironment();
  const ask = (owner: string) => stdoutDuring(() => main(["installation", "scheduler", owner], environment, { fetch: api.fetch, now: () => NOW }));
  const acme = await ask("acme");
  assert.deepEqual(JSON.parse(acme.written.join("")), { appSlug: "atom-bot", installation: { id: "7", permissions: { organization_projects: "write" } } });
  const other = await ask("other");
  assert.deepEqual(JSON.parse(other.written.join("")), { appSlug: "atom-bot", installation: null });
  assert.ok(api.calls.every(({ method }) => method === "GET"), "nothing is minted or written");
});

test("HEY-8: `app-token.ts installed <role> <repo>...` names the repositories the App is not installed on, each asked by name", async () => {
  const api = githubWithOneInstallation();
  const { code, written } = await stdoutDuring(() => main(["installed", "scheduler", "acme/app", "acme/site"], appEnvironment(), { fetch: api.fetch, now: () => NOW }));
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(written.join("")), { appSlug: "atom-bot", missing: ["acme/site"] });
  assert.deepEqual(api.calls.map(({ url }) => new URL(url).pathname), ["/app", "/repos/acme/app/installation", "/repos/acme/site/installation"]);
});

test("HEY-8: a suspended installation is not an installed one", async () => {
  const api = githubWithOneInstallation();
  const { written } = await stdoutDuring(() => main(["installed", "scheduler", "acme/app", "acme/paused"], appEnvironment(), { fetch: api.fetch, now: () => NOW }));
  assert.deepEqual(JSON.parse(written.join("")).missing, ["acme/paused"]);
});

test("HEY-8: an answer that is neither an installation nor a 404 is a failure, never `not installed`; a question asked without its argument is usage", async () => {
  const environment = appEnvironment();
  const errors = await errorsDuring(async () => {
    assert.equal(await main(["installed", "scheduler", "acme/app"], environment, { fetch: githubWithOneInstallation({ status: 502 }).fetch, now: () => NOW }), 1);
    assert.equal(await main(["installation", "scheduler"], environment, {}), 2);
    assert.equal(await main(["installed", "scheduler"], environment, {}), 2);
  });
  assert.match(errors[0], /app token: installation: GET \/repos\/acme\/app\/installation answered 502/);
  assert.match(errors[1], /usage: app-token\.ts installation .* <organisation>/);
});
