// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- each run is `bin.ts` on a host file in a temporary directory, which the program refuses or fails on before it reaches a network, `gh` or herdr
/** HEY-123: `bin.ts` is the process launchd watches, so it is what turns a refused start into an exit launchd does not restart, and it keeps that rule from the program it runs. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { programEnvironment } from "./bin-program.ts";
import { temporaryDirectory } from "./lib/temporary-fixture.ts";
import { stateDirectory } from "./messaging/listen-program.ts";

const BIN = fileURLToPath(new URL("./bin.ts", import.meta.url));
const RUN_LIMIT_MS = 60_000;
const HIGHEST_PORT = 65_535;
const WHY_ZERO = /refused \(exit 2\); exiting 0 so launchd does not restart a refusal/;
const UNDER_LAUNCHD = { ATOMAUT_REFUSED_EXIT: "0" };

/** A home and a host file holding `host`, in a temporary directory. */
function installation(host: string) {
  const home = temporaryDirectory("bin-exit-");
  const hostPath = join(home, "host.json");
  writeFileSync(hostPath, host);
  return { home, hostPath };
}

type Site = ReturnType<typeof installation>;

/** A ticket-only host file with the `tickets` block given. */
const ticketHost = (tickets: Record<string, unknown>) => JSON.stringify({ clones: { app: "/nowhere/app" }, tickets });
const UNPARSABLE = "{";

/** What `commandArguments` does on `site` as a refusal: exit 2 by hand, and 0 under launchd, with the program's `reason` on stderr both times and why it is 0 the second. */
function assertRefusal(site: Site, commandArguments: string[], reason: RegExp): void {
  const byHand = agentOrg(site, commandArguments);
  assert.equal(byHand.status, 2, byHand.stderr);
  assert.match(byHand.stderr, reason);
  assert.doesNotMatch(byHand.stderr, WHY_ZERO);
  const underLaunchd = agentOrg(site, commandArguments, UNDER_LAUNCHD);
  assert.equal(underLaunchd.status, 0, underLaunchd.stderr);
  assert.match(underLaunchd.stderr, reason, "the refusal's own line is still on the log");
  assert.match(underLaunchd.stderr, WHY_ZERO);
}

/** `agent-org` with `commandArguments` on `site` (its `home` and its host file at `hostPath`), by hand or with `extra` in its environment. */
function agentOrg({ home, hostPath }: Site, commandArguments: string[], extra: Record<string, string> = {}) {
  const environment = { ...process.env, HOME: home, ATOMAUT_HOST: hostPath, ATOMAUT_REFUSED_EXIT: "", ...extra };
  const { status, stderr } = spawnSync(process.execPath, [BIN, ...commandArguments], { env: environment, encoding: "utf8", timeout: RUN_LIMIT_MS });
  return { status, stderr };
}

test("bin.ts's own refusal, an unknown command, exits 2 by hand and 0 under launchd", () => {
  assertRefusal(installation(UNPARSABLE), ["no-such-command"], /`no-such-command` is not a command/);
});

test("the instance and the ui refuse a host file that does not parse: exit 2, and 0 under launchd", () => {
  for (const command of ["ticket:serve", "ticket:ui"]) assertRefusal(installation(UNPARSABLE), [command, "--no-open"], /which is not valid JSON/);
});

test("the ui refuses a port another process holds: exit 2, and 0 under launchd", async () => {
  const holder = createServer();
  await new Promise<void>((done) => holder.listen(0, "127.0.0.1", done));
  const { port } = holder.address() as AddressInfo;
  const other = port === HIGHEST_PORT ? port - 1 : port + 1;
  after(() => holder.close());
  assertRefusal(installation(ticketHost({ port: other, uiPort: port })), ["ticket:ui", "--no-open"], /cannot listen on 127\.0\.0\.1:\d+: .*EADDRINUSE/);
});

/** `messaging:listen` on `site`, with `extra` in its environment, fails rather than refuses: exit 1. */
function assertFailure(site: Site, extra: Record<string, string>): void {
  const failed = agentOrg(site, ["messaging:listen"], extra);
  assert.equal(failed.status, 1, failed.stderr);
  assert.doesNotMatch(failed.stderr, WHY_ZERO);
}

test("a failure that is not a refusal exits 1 with or without the variable, so launchd restarts it", () => {
  const site = installation(ticketHost({ messaging: { provider: "voice" } }));
  mkdirSync(dirname(stateDirectory(site.home)), { recursive: true });
  writeFileSync(stateDirectory(site.home), "not a directory");
  assertFailure(site, {});
  assertFailure(site, UNDER_LAUNCHD);
});

test("the variable never reaches the program: a command a worker runs under the instance keeps its own exit 2", () => {
  const given = { ...UNDER_LAUNCHD, PATH: "/usr/bin", ATOMAUT_HOST: "/h.json" };
  for (const command of ["ticket:serve", "messaging:listen"]) {
    assert.deepEqual(programEnvironment(command, given, { hostFile: () => "/unused.json" }), { PATH: "/usr/bin", ATOMAUT_HOST: "/h.json" });
  }
});

const account = (): string => "/gh/workers";

test("HEY-267: state:path is handed the host file and no gh account", () => {
  const given = { PATH: "/usr/bin" };
  assert.deepEqual(programEnvironment("state:path", given, { hostFile: () => "/h.json", ghConfigDir: account }), { PATH: "/usr/bin", ATOMAUT_HOST: "/h.json" });
  assert.deepEqual(programEnvironment("state:path", { ATOMAUT_HOST: "/own.json" }, { hostFile: () => "/unused.json", ghConfigDir: account }), { ATOMAUT_HOST: "/own.json" });
  assert.deepEqual(programEnvironment("ticket:serve", given, { hostFile: () => "/h.json", ghConfigDir: account }), { PATH: "/usr/bin", ATOMAUT_HOST: "/h.json", GH_CONFIG_DIR: "/gh/workers" });
  assert.deepEqual(programEnvironment("doctor", given, { hostFile: () => "/h.json", ghConfigDir: account }), given);
});
