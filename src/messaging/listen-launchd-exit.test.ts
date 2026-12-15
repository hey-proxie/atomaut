// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the Telegram token and chairman files are fixtures in a temporary HOME, the network is a stand-in `fetch`, and every GitHub call is injected; nothing is sent
/**
 * HEY-71: under launchd (`AGENT_ORG_REFUSED_EXIT=0`, which only the macOS `listener` service sets) a refusal exits 0, so `KeepAlive { SuccessfulExit = false }` does not restart it in a loop;
 * without the variable it exits 2 as the systemd unit and a hand run expect, and a failure exits 1 either way, so launchd restarts it.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { acquireLock, EXIT, main, stateDirectory } from "./listen.ts";

const scratch = mkdtempSync(join(tmpdir(), "listen-launchd-exit-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let nextDir = 0;

const UNDER_LAUNCHD = { AGENT_ORG_REFUSED_EXIT: "0" };
const WHY_ZERO = /refused; exiting 0 so launchd does not restart a refusal/;
const github = { readRow: async () => { throw new Error("no row is read"); } } as never;
const noNetwork = (async () => { throw new Error("a refusal reaches no network"); }) as unknown as typeof fetch;

type Site = Readonly<{ home: string; root: string }>;
type Result = Readonly<{ code: number; said: string }>;
/** What a scenario does in the environment `env` it is given. */
type Scenario = (env: Record<string, string>) => Promise<Result>;

/** A project root and home with messaging on, and the two secret files `listen` reads. */
function installation(): Site {
  nextDir += 1;
  const home = join(scratch, `home-${nextDir}`);
  const root = join(scratch, `root-${nextDir}`);
  const secrets = join(home, ".config", "agent-org");
  mkdirSync(secrets, { recursive: true, mode: 0o700 });
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  writeFileSync(join(secrets, "telegram-token"), "123456:fixture-token\n", { mode: 0o600 });
  writeFileSync(join(secrets, "chairman.json"), JSON.stringify({ userId: 4242, chatId: 4242 }), { mode: 0o600 });
  const messaging = { provider: "telegram", tokenFile: "~/.config/agent-org/telegram-token", chairmanFile: "~/.config/agent-org/chairman.json" };
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ schema: 1, messaging }));
  return { home, root };
}

/** `main` at `site` in `env`, whose `GH_CONFIG_DIR` declares the GitHub account (a run with none writes as nobody, so it has no GitHub of its own); `argv` are its flags. A run that is not refused has nothing to end it but the two seconds this gives it. */
async function runAt(site: Site, env: Record<string, string | undefined>, argv: string[] = []): Promise<Result> {
  const said: string[] = [];
  const sleep = () => new Promise<void>((resolve) => { setTimeout(resolve, 5); });
  const code = await main({ ...site, env, argv, github: env.GH_CONFIG_DIR === undefined ? undefined : github, fetch: noNetwork, sleep, signal: AbortSignal.timeout(2000), err: (line) => said.push(line) });
  return { code, said: said.join("\n") };
}

const withAccount = (env: Record<string, string>) => ({ GH_CONFIG_DIR: "/nowhere", ...env });

type Outcomes = Readonly<{ byHand: Result; underLaunchd: Result }>;

/** What every refusal does, as `outcomes` of one scenario show: 2 by hand, with `reason` on the log and nothing about launchd; 0 under launchd, with the same `reason` and then why it is 0. */
function assertRefused(outcomes: Outcomes, reason: RegExp): void {
  const { byHand, underLaunchd } = outcomes;
  assert.equal(byHand.code, EXIT.refused, byHand.said);
  assert.match(byHand.said, reason);
  assert.doesNotMatch(byHand.said, WHY_ZERO);
  assert.equal(underLaunchd.code, EXIT.ok, underLaunchd.said);
  assert.match(underLaunchd.said, reason, "the refusal's own line is still on the log");
  assert.match(underLaunchd.said, WHY_ZERO);
}

/** Runs `scenario` by hand, and under launchd. */
async function bothWays(scenario: Scenario): Promise<Outcomes> {
  return { byHand: await scenario({}), underLaunchd: await scenario(UNDER_LAUNCHD) };
}

const holdingTheLock = (site: Site) => acquireLock(join(stateDirectory(site.home), "listener.lock"), { pid: process.ppid });

test("a listener already holding the lock is a refusal: exit 2, and exit 0 under launchd with its reason on the log", async () => {
  const site = installation();
  const lock = holdingTheLock(site);
  const results = await bothWays((env) => runAt(site, withAccount(env)));
  lock.release();
  assertRefused(results, /another messaging:listen is running here/);
});

test("a flag the command does not have is a refusal: exit 2, and exit 0 under launchd", async () => {
  assertRefused(await bothWays((env) => runAt(installation(), withAccount(env), ["--no-such-flag"])), /usage: messaging:listen/);
});

test("no GitHub account declared is a refusal: exit 2, and exit 0 under launchd", async () => {
  assertRefused(await bothWays((env) => runAt(installation(), env)), /no GitHub account is declared/);
});

test("a messaging config that is refused (a malformed project.json) is exit 2, and exit 0 under launchd", async () => {
  const malformed = (env: Record<string, string>) => {
    const site = installation();
    writeFileSync(join(site.root, ".agent-org", "project.json"), JSON.stringify({ schema: 1, messaging: { provider: "telegram", tokenFile: 7 } }));
    return runAt(site, withAccount(env));
  };
  assertRefused(await bothWays(malformed), /MALFORMED/);
});

test("a failure that is not a refusal exits 1 with or without the variable, so launchd restarts it", async () => {
  const unwritable = (env: Record<string, string>) => {
    const site = installation();
    mkdirSync(dirname(stateDirectory(site.home)), { recursive: true });
    writeFileSync(stateDirectory(site.home), "not a directory");
    return runAt(site, withAccount(env));
  };
  const { byHand, underLaunchd } = await bothWays(unwritable);
  assert.deepEqual([byHand.code, underLaunchd.code], [EXIT.failed, EXIT.failed], `${byHand.said}\n${underLaunchd.said}`);
  assert.doesNotMatch(underLaunchd.said, WHY_ZERO);
});
