// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the Telegram token and chairman files are fixtures in a temporary HOME, the network is a stand-in `fetch`, and every GitHub call is injected; nothing is sent
/**
 * HEY-71: what `messaging:listen` exits with: 2 for a refusal, which a restart does not mend, and 1 for a failure, which it may. Under launchd `bin.ts` turns the 2 into 0 (`bin.e2e.test.ts`), so the
 * listener knows nothing of that rule.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { acquireLock, EXIT, main, stateDirectory } from "./listen-program.ts";
import type { Result, Site } from "./listen-exit-codes.types.ts";

const scratch = mkdtempSync(join(tmpdir(), "listen-launchd-exit-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const directories = { next: 0 };

const github = { readRow: async () => { throw new Error("no row is read"); } } as never;
const noNetwork = (async () => { throw new Error("a refusal reaches no network"); }) as unknown as typeof fetch;

/** A project root and home with messaging on, and the two secret files `listen` reads. */
function installation(): Site {
  directories.next += 1;
  const home = join(scratch, `home-${directories.next}`);
  const root = join(scratch, `root-${directories.next}`);
  const secrets = join(home, ".config", "agent-org");
  mkdirSync(secrets, { recursive: true, mode: 0o700 });
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  writeFileSync(join(secrets, "telegram-token"), "123456:fixture-token\n", { mode: 0o600 });
  writeFileSync(join(secrets, "chairman.json"), JSON.stringify({ userId: 4242, chatId: 4242 }), { mode: 0o600 });
  const messaging = { provider: "telegram", tokenFile: "~/.config/agent-org/telegram-token", chairmanFile: "~/.config/agent-org/chairman.json" };
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ schema: 1, messaging }));
  return { home, root };
}

/**
 * `main` at `site` in `environment`, whose `GH_CONFIG_DIR` declares the GitHub account (a run with none writes as nobody, so it has no GitHub of its own); `argv` are its flags. A run that is not refused has nothing to end it but the two seconds this gives it.
 * @param site the project root and home the run is at
 * @param environment the environment variables the run is given
 * @param argv the command-line flags of the run
 */
async function runAt(site: Site, environment: Record<string, string | undefined>, argv: string[] = []): Promise<Result> {
  const said: string[] = [];
  const sleep = () => new Promise<void>((resolve) => { setTimeout(resolve, 5); });
  const code = await main({ ...site, env: environment, argv, github: environment.GH_CONFIG_DIR === undefined ? undefined : github, fetch: noNetwork, sleep, signal: AbortSignal.timeout(2000), err: (line) => { said.push(line); } });
  return { code, said: said.join("\n") };
}

const withAccount = (environment: Record<string, string>) => ({ GH_CONFIG_DIR: "/nowhere", ...environment });

function assertRefused(refused: Result, reason: RegExp): void {
  assert.equal(refused.code, EXIT.refused, refused.said);
  assert.match(refused.said, reason);
}

const holdingTheLock = (site: Site) => acquireLock(join(stateDirectory(site.home), "listener.lock"), { pid: process.ppid });

test("a listener already holding the lock is a refusal", async () => {
  const site = installation();
  const lock = holdingTheLock(site);
  const refused = await runAt(site, withAccount({}));
  lock.release();
  assertRefused(refused, /another messaging:listen is running here/);
});

test("a flag the command does not have is a refusal", async () => {
  assertRefused(await runAt(installation(), withAccount({}), ["--no-such-flag"]), /usage: messaging:listen/);
});

test("no GitHub account declared is a refusal", async () => {
  assertRefused(await runAt(installation(), {}), /no GitHub account is declared/);
});

test("a messaging config that is refused (a malformed project.json) is a refusal", async () => {
  const site = installation();
  writeFileSync(join(site.root, ".agent-org", "project.json"), JSON.stringify({ schema: 1, messaging: { provider: "telegram", tokenFile: 7 } }));
  assertRefused(await runAt(site, withAccount({})), /MALFORMED/);
});

test("a failure that is not a refusal exits 1", async () => {
  const site = installation();
  mkdirSync(dirname(stateDirectory(site.home)), { recursive: true });
  writeFileSync(stateDirectory(site.home), "not a directory");
  const failed = await runAt(site, withAccount({}));
  assert.equal(failed.code, EXIT.failed, failed.said);
});
