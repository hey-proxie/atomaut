// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` (`A11Y_GH_REAL`) and a stub minter (`A11Y_APP_NODE`/`A11Y_APP_TOKEN_SCRIPT`); the GitHub API is a recorder handed to `mintInstallationToken`, so no `gh` starts and nothing reaches the network or any account's config.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { AppTokenFailure, REFRESH_MARGIN_SECONDS, appJwt, appToken, formatTokenFile, installationGrant, mintInstallationToken, rateLimitedUntilIn, parseTokenFile, permissionsMain, tokenPath } from "./app-token-program.ts";
import type { AnswerRun, AppIdentity, FakeGithubOptions, Fetch, InstallationFakeOptions, RecordedCall } from "./app-token.types.ts";
import { refusalKind } from "../../src/gh-ledger/retry-queue.ts";
import { wrapperRoles } from "./wrapper.ts";
import { errorsDuring, stdoutDuring } from "./output-capture.test.support.ts";
import { textFor, HOUR } from "./app-token.test.support.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" },
});

const APP: AppIdentity = { appId: "123456", keyPath: "/keys/scheduler.pem" };

const NOW = 1_800_000_000;

const expiresAtOf = (secondsFromNow: number) => new Date((NOW + secondsFromNow) * 1000).toISOString();

/**
 * A reply of `fetch` with `status` and a JSON body.
 * @param status the reply's status
 * @param body what the body is the JSON of
 */
const reply = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });

/**
 * The stage a run failed at, `no failure` when it did not fail, or `wrong error` when it failed with something that is not an {@link AppTokenFailure}.
 * @param run the call to make
 */
const stage = async (run: AnswerRun): Promise<string> => {
  try {
    await run();
    return "no failure";
  } catch (error) {
    return error instanceof AppTokenFailure ? error.stage : "wrong error";
  }
};

/**
 * What a call says of its failure: `minted` when it does not fail, else the failure's message and its cause.
 * @param run the call to make
 */
const mintOutcome = async (run: AnswerRun): Promise<string> => {
  try {
    await run();
    return "minted";
  } catch (error) {
    return (error as Error).message + String((error as Error).cause);
  }
};

/**
 * The message of the failure a call ends with, or nothing when it does not fail.
 * @param run the call to make
 */
const failureMessage = async (run: AnswerRun): Promise<string> => {
  try {
    await run();
    return "";
  } catch (error) {
    return (error as Error).message;
  }
};

/** A key reader for a key that cannot be read. */
const unreadable = () => { throw new Error("EACCES"); };

/**
 * A GitHub that answers the two calls a mint makes and records them.
 * @param options what the fake answers
 * @param options.installations what `GET /app/installations` lists
 * @param options.tokenStatus the status of the token call
 * @param options.token the token the call returns
 * @param options.lifetime how many seconds the token lives
 * @param options.reject whether the call fails with a network error
 */
function fakeGithub(options: FakeGithubOptions = {}) {
  const calls: RecordedCall[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, method: init.method, authorization: init.headers.authorization });
    if (options.reject) throw new Error("ECONNRESET");
    if (init.method === "GET") return reply(200, (options.installations ?? [42]).map((id) => ({ id })));
    return reply(options.tokenStatus ?? 201, { token: options.token ?? "ghs_minted", expires_at: expiresAtOf(options.lifetime ?? HOUR) });
  };
  return { fetch, calls };
}

test("#4900: the app's JWT is RS256, issued by the app id, lives under ten minutes and verifies against its public key", () => {
  const jwt = appJwt({ appId: APP.appId, privateKey, now: NOW });
  const [header, claims, signature] = jwt.split(".", 3);
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url").toString()), { alg: "RS256", typ: "JWT" });
  const body = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert.equal(body.iss, "123456");
  assert.ok(body.exp - body.iat <= 600, `GitHub refuses a JWT living past ten minutes; this one lives ${body.exp - body.iat}s`);
  assert.ok(body.iat < NOW && body.exp > NOW, "iat is backdated for clock skew and exp is ahead");
  const verified = createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature, "base64url"));
  assert.equal(verified, true, "POSITIVE CONTROL: a signature that does not verify would make every other assertion about the JWT vacuous");
});

test("#4900: minting trades the JWT for an installation token: the only installation is discovered, the token and its expiry come back", async () => {
  const api = fakeGithub({ installations: [42], token: "ghs_abc" });
  const minted = await mintInstallationToken({ app: APP, privateKey, fetch: api.fetch, now: NOW });
  assert.deepEqual(minted, { token: "ghs_abc", expiresAt: NOW + HOUR });
  assert.deepEqual(api.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ["GET /app/installations", "POST /app/installations/42/access_tokens"]);
  assert.ok(api.calls.every((c) => c.authorization.startsWith("Bearer ") && c.authorization.split(".").length === 3), "both calls carry the app JWT");
});

test("#4900: a declared installation id skips discovery; two installations and none are refused naming `installationId`", async () => {
  const declared = fakeGithub();
  await mintInstallationToken({ app: { ...APP, installationId: "77" }, privateKey, fetch: declared.fetch, now: NOW });
  assert.deepEqual(declared.calls.map((c) => new URL(c.url).pathname), ["/app/installations/77/access_tokens"]);
  for (const installations of [[1, 2], []]) {
    await assert.rejects(mintInstallationToken({ app: APP, privateKey, fetch: fakeGithub({ installations }).fetch, now: NOW }),
      (error: unknown) => error instanceof AppTokenFailure && error.stage === "installation" && /installationId/.test(error.message));
  }
});

test("#4900: every failure names its stage and none puts a token or key byte in the message", async () => {
  assert.equal(await stage(() => mintInstallationToken({ app: APP, privateKey: "not a key", fetch: fakeGithub().fetch, now: NOW })), "key");
  assert.equal(await stage(() => mintInstallationToken({ app: APP, privateKey, fetch: fakeGithub({ tokenStatus: 403 }).fetch, now: NOW })), "token");
  assert.equal(await stage(() => mintInstallationToken({ app: APP, privateKey, fetch: fakeGithub({ reject: true }).fetch, now: NOW })), "installation");
  const refused = await mintOutcome(() => mintInstallationToken({ app: APP, privateKey: "-----BEGIN RSA PRIVATE KEY-----\nSECRET", fetch: fakeGithub().fetch, now: NOW }));
  assert.ok(!refused.includes("SECRET"), "the key's bytes are not in what a failure says");
});

test("#4900: a cached token with more than the margin left is served without a mint; with less it is replaced; both are the file's bytes", async () => {
  const directory = temporaryDirectory("app-token-4900-");
  const api = fakeGithub({ token: "ghs_fresh" });
  const dependencies = { now: () => NOW, fetch: api.fetch, readKey: () => privateKey };
  const first = await appToken({ role: "scheduler", app: APP, cacheDirectory: directory, dependencies: dependencies });
  assert.deepEqual([first.source, first.token], ["minted", "ghs_fresh"]);
  assert.equal(api.calls.length, 2, "POSITIVE CONTROL: the first call minted (discovery + token)");
  assert.equal(statSync(tokenPath(directory, "scheduler")).mode & 0o777, 0o600, "the token file is private");
  assert.equal(statSync(directory).mode & 0o777, 0o700, "and so is its directory");

  const again = await appToken({ role: "scheduler", app: APP, cacheDirectory: directory, dependencies: { ...dependencies, now: () => NOW + HOUR - REFRESH_MARGIN_SECONDS - 1 } });
  assert.deepEqual([again.source, again.token], ["cache", "ghs_fresh"]);
  assert.equal(api.calls.length, 2, "no call was made for a token with more than the margin left");

  const refreshed = await appToken({ role: "scheduler", app: APP, cacheDirectory: directory, dependencies: { ...dependencies, now: () => NOW + HOUR - REFRESH_MARGIN_SECONDS } });
  assert.equal(refreshed.source, "minted", "at the margin the token is replaced BEFORE it expires, not after");
  assert.equal(api.calls.length, 4);
});

test("#4900: a torn, foreign or absent cache file is a miss and never a token; one role's refresh does not touch another's file", async () => {
  assert.equal(parseTokenFile(formatTokenFile({ token: "ghs_x", expiresAt: 5 }))?.token, "ghs_x");
  for (const text of ["", "garbage", "123", "abc ghs_x\n", "123 ghs_x extra\n"]) assert.equal(parseTokenFile(text), null, JSON.stringify(text));
  const directory = temporaryDirectory("app-token-4900-");
  writeFileSync(tokenPath(directory, "workers"), formatTokenFile({ token: "ghs_workers", expiresAt: NOW + HOUR }));
  writeFileSync(tokenPath(directory, "scheduler"), "torn");
  const api = fakeGithub({ token: "ghs_sched" });
  const got = await appToken({ role: "scheduler", app: APP, cacheDirectory: directory, dependencies: { now: () => NOW, fetch: api.fetch, readKey: () => privateKey } });
  assert.equal(got.source, "minted");
  assert.equal(readFileSync(tokenPath(directory, "workers"), "utf8"), `${NOW + HOUR} ghs_workers\n`, "the other role's file is untouched");
});

test("#4900: an unreadable key is a failure at the `key` stage, and nothing is written", async () => {
  const directory = temporaryDirectory("app-token-4900-");
  await assert.rejects(appToken({ role: "scheduler", app: APP, cacheDirectory: directory, dependencies: { now: () => NOW, fetch: fakeGithub().fetch, readKey: unreadable } }),
    (error: unknown) => error instanceof AppTokenFailure && error.stage === "key" && error.message.includes(APP.keyPath));
  assert.equal(existsSync(tokenPath(directory, "scheduler")), false);
});

const SCHEDULER_APP = { mode: "github-apps", appId: "123456", keyPath: "/home/h/.config/agent-org/apps/a11ign-scheduler.pem" };

test("#4900: the shipped wrapper renders with the host's values, and `APP_ROLES` lists exactly the app-backed roles", () => {
  const none = textFor({});
  assert.match(none, /^APP_ROLES=\$\{A11Y_APP_ROLES-\}$/m, "no app declared: the wrapper takes none of the new paths");
  assert.equal(none.includes("@@"), false, "every placeholder the wrapper carries has a value");
  const some = textFor({ managers: SCHEDULER_APP, scheduler: SCHEDULER_APP });
  assert.deepEqual(wrapperRoles(some), ["scheduler", "managers"]);
  assert.match(some, /^  app_dir=\$\{A11Y_APP_TOKEN_DIR:-\/home\/h\/\.cache\/atomaut\/app-tokens\}$/m, "undeclared stateDir: the directory the units have always used");
  assert.match(some, /^  app_script=\$\{A11Y_APP_TOKEN_SCRIPT:-\/home\/h\/p\/packages\/agent-org\/plugins\/github\/app-token\.ts\}$/m, "the minter is the plugin's, under the primary project's tool");
  const installed = textFor({}, { binDir: "/home/h/bin", tool: "/home/h/agent-org", checkout: "/home/h/p", stateEntry: (name) => `/home/h/state/${name}` });
  assert.match(installed, /app_dir=\$\{A11Y_APP_TOKEN_DIR:-\/home\/h\/state\/app-tokens\}/);
  assert.match(installed, /app_script=\$\{A11Y_APP_TOKEN_SCRIPT:-\/home\/h\/agent-org\/plugins\/github\/app-token\.ts\}/);
});

/**
 * A GitHub that answers `GET /app/installations` (the list) and `GET /app/installations/{id}` (the installation), and records every call, so a test can see that no token was asked for.
 * @param options what the fake answers
 * @param options.installations the ids `GET /app/installations` lists
 * @param options.permissions the installation's grant
 * @param options.status the reply status of the installation read
 */
function githubWithInstallation(options: InstallationFakeOptions = {}) {
  const calls: RecordedCall[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, method: init.method, authorization: init.headers.authorization });
    const path = new URL(url).pathname;
    if (path === "/app/installations") return reply(200, (options.installations ?? [42]).map((id) => ({ id })));
    if (path.startsWith("/app/installations/") && !path.endsWith("/access_tokens")) {
      return reply(options.status ?? 200, { id: 42, app_slug: "a11ign-reviewer", html_url: "https://github.com/organizations/a11ign/settings/installations/42", permissions: options.permissions ?? { contents: "read", statuses: "write" } });
    }
    throw new Error(`unexpected ${init.method} ${url}`);
  };
  return { fetch, calls };
}

test("A11-172: the installation's permissions are read with the App's JWT, by a GET that mints no token, and the declared installation is read without listing", async () => {
  const { fetch, calls } = githubWithInstallation();
  const grant = await installationGrant({ app: { ...APP, installationId: "42" }, privateKey, fetch, now: NOW });
  assert.deepEqual(grant, { permissions: { contents: "read", statuses: "write" }, appSlug: "a11ign-reviewer", htmlUrl: "https://github.com/organizations/a11ign/settings/installations/42" });
  assert.deepEqual(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`), ["GET /app/installations/42"], "one read, with no list and no access_tokens call");
  const [jwtHeader, payload, signature] = calls[0].authorization.replace("Bearer ", "").split(".", 3);
  assert.equal(JSON.parse(Buffer.from(payload, "base64url").toString()).iss, APP.appId);
  assert.ok(createVerify("RSA-SHA256").update(`${jwtHeader}.${payload}`).verify(publicKey, Buffer.from(signature, "base64url")), "the JWT verifies against the App's public key");
});

test("A11-172: an App with one installation, declared nowhere, is found and read; one that answers an error names the stage that failed", async () => {
  const { fetch, calls } = githubWithInstallation({ installations: [7] });
  await installationGrant({ app: APP, privateKey, fetch, now: NOW });
  assert.deepEqual(calls.map((call) => new URL(call.url).pathname), ["/app/installations", "/app/installations/7"]);
  const refused = githubWithInstallation({ status: 401 });
  await assert.rejects(() => installationGrant({ app: { ...APP, installationId: "42" }, privateKey, fetch: refused.fetch, now: NOW }), (error: unknown) => error instanceof AppTokenFailure && error.stage === "installation" && /answered 401/.test(error.message));
  await assert.rejects(() => installationGrant({ app: APP, privateKey: "not a key", fetch, now: NOW }), (error: unknown) => error instanceof AppTokenFailure && error.stage === "key");
});

test("A11-172: `app-token.ts permissions <role>` prints the grant as JSON for the doctor row, and says why on stderr when it cannot", async () => {
  const directory = temporaryDirectory("app-token-permissions-");
  const keyPath = join(directory, "reviewer.pem");
  writeFileSync(keyPath, privateKey);
  const environment = { A11Y_APP_ID: "123456", A11Y_APP_KEY_PATH: keyPath, A11Y_APP_INSTALLATION_ID: "42" };
  const { code, written } = await stdoutDuring(() => permissionsMain(["reviewer"], environment, { fetch: githubWithInstallation().fetch, now: () => NOW }));
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(written.join("")), { permissions: { contents: "read", statuses: "write" }, appSlug: "a11ign-reviewer", htmlUrl: "https://github.com/organizations/a11ign/settings/installations/42" });
  const errors = await errorsDuring(async () => {
    assert.equal(await permissionsMain(["reviewer"], { ...environment, A11Y_APP_KEY_PATH: join(directory, "missing.pem") }, { fetch: githubWithInstallation().fetch }), 1);
    assert.equal(await permissionsMain(["nobody"], environment, {}), 2);
    assert.equal(await permissionsMain(["reviewer"], { A11Y_APP_ID: "1" }, {}), 2);
  });
  assert.match(errors[0], /app token: key: .*missing\.pem cannot be read/);
});

test("HEY-75: a mint GitHub refuses for a rate limit says when to ask again, at the reply's reset", async () => {
  const { message } = await refusedMint(403, { "x-ratelimit-reset": "1800000000" });
  assert.match(message, /^app token: token: rate limited, retry after 2027-01-15T08:00:00Z: POST \S+ answered 403: /);
  assert.equal(refusalKind(message), "primary", "the retry queue still reads it as a rate limit, so it keeps a held write");
  const secondary = await refusedMint(403, {}, "You have exceeded a secondary rate limit");
  assert.equal(refusalKind(secondary.message), "secondary");
  const exhausted = await refusedMint(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1800000000" }, "forbidden");
  assert.equal(exhausted.until, 1_800_000_000_000);
  const slowed = await refusedMint(429, {}, "slow down");
  assert.equal(slowed.message.startsWith("app token: token: rate limited, retry after "), true);
  const hit = await refusedMint(500, { "x-ratelimit-reset": "1800000000" }, "Rate Limit hit");
  assert.equal(hit.until, 1_800_000_000_000, "any status that says so");
  const server = await refusedMint(500, {}, "Server Error");
  assert.match(server.message, /^app token: token: POST \S+ answered 500: /);
  const resource = await refusedMint(403, {}, "Resource not accessible by integration");
  assert.match(resource.message, /answered 403: Resource not accessible/, "a refusal that is no rate limit stays as it was");
});

test("HEY-75: `retry-after` comes before the reset, and a refusal that names neither says a minute from now", async () => {
  await assertWaits({ "retry-after": "300", "x-ratelimit-reset": "1800000000" }, 300_000);
  await assertWaits({}, 60_000);
});

/** A refused mint of `headers` says to ask again about `wait` ms from now. */
async function assertWaits(headers: Record<string, string>, wait: number): Promise<void> {
  const before = Date.now();
  const { until } = await refusedMint(403, headers);
  assert.ok(until >= before + wait - 1000 && until <= Date.now() + wait, `${until - before} is about ${wait}`);
}

/** What a mint whose every request GitHub answers `status` with `headers` and `body` fails with. */
async function refusedMint(status: number, headers: Record<string, string>, body = "API rate limit exceeded for app") {
  const fetch: Fetch = async () => ({ status, text: async () => body, headers: { get: (name) => headers[name] ?? null } });
  const message = await failureMessage(() => mintInstallationToken({ app: { ...APP, installationId: "77" }, privateKey, fetch, now: NOW }));
  return { message, until: Date.parse(rateLimitedUntilIn(message) ?? "") };
}
