/**
 * The fixtures of the reply command's tests: the fake GitHub the command reads, the project and secret files it is run with, and the run itself, with every seam injected.
 */
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeProvider } from "../providers/fake-provider.ts";
import { fakeRow, fakeRowPull, messagingHost, noGh, type FakeRowsWorld } from "../../plugins/fakes/messaging-world.test.support.ts";
import { readLedgerLines } from "../ledger/ledger.ts";
import { assertReadOnlySystemctl, main } from "./reply-cli.ts";
import { defaultLedgerPath } from "../ledger/state.ts";

export const NOW = Date.parse("2026-10-02T14:05:30Z");
export const STAMP = "as of 14:05Z";
export const REPO = "a11ign/a11ign";
export const TOKEN = "123456:fixture-token";
export const CHAT_ID = 4242;
const PRIVATE_MODE = 0o600;

export const scratch = mkdtempSync(join(tmpdir(), "messaging-reply-cli-"));
let nextCase = 0;

/**
 * Row #3542 is closed, and there is no pull request of that number: the pull request read of it is a 404, as GitHub answers for an issue.
 * @param world the fake GitHub, which is seeded in place
 */
export function closedRowWorld(world: FakeRowsWorld): void {
  seedWorld(world);
  world.rows.set(3542, fakeRow(world, 3542, { state: "CLOSED" }));
}

/**
 * What the fake GitHub holds: row 3071 (open, with comment 5), two rows waiting, pull request 2881 merged and approved, and run 36891064128 concluded in success.
 * @param world the fake GitHub, which is filled in place
 */
export function seedWorld(world: FakeRowsWorld): void {
  world.rows.set(3071, fakeRow(world, 3071, { labels: ["lane:any"], comments: [{ id: 5, body: "Ruled: hold.", createdAt: "2026-10-02T09:00:00Z" }] }));
  for (const number of [1, 2]) world.rows.set(number, fakeRow(world, number, { labels: ["ready"] }));
  world.pulls.set(2881, fakeRowPull(2881, { merged: true, mergedAt: "2026-10-02T11:00:00Z", reviewDecision: "APPROVED" }));
  world.reports.messaging.runs.set(36891064128, { status: "completed", conclusion: "success" });
}

/**
 * Runs the command with everything injected and collects what it said.
 * @param argv the arguments the command is run with
 * @param options the settings of the run, each optional
 * @param options.messaging whether the project declares messaging
 * @param options.env the environment the command sees
 * @param options.stdin the text the command reads from stdin
 * @param options.seed the function that seeds the fake GitHub
 * @param options.provider the fake provider the command is handed, when no `providers` are given
 * @param options.providers the providers the command is given, keyed by name; with `fetch` given and no `providers`, the command builds the REAL Telegram provider, which is how the secret-file wiring is exercised
 * @param options.fetch the fake `fetch`, with which the command builds the REAL Telegram provider, which is how the secret-file wiring is exercised
 * @param options.home the home directory of the run
 * @param options.root the project root of the run
 * @param options.wakeLedgerPath the function that names the wake ledger
 * @param options.inbound the refs of messages from the chairman the ledger starts with, which is what `--to` is checked against (`ledger` in the result is what the command wrote AFTER those)
 * @param options.spoken whether the provider is spoken
 */
type RunOptions = {
  messaging?: boolean; env?: Record<string, string | undefined>; stdin?: string; seed?: (world: FakeRowsWorld) => void; provider?: ReturnType<typeof createFakeProvider>;
  providers?: Record<string, any>; fetch?: typeof fetch; home?: string; root?: string; wakeLedgerPath?: () => Promise<string>; inbound?: string[]; spoken?: boolean;
};

export async function run(argv: string[], { messaging = true, env: environment = { GH_CONFIG_DIR: "/workers/gh" }, stdin = "", seed = seedWorld, provider = createFakeProvider(), providers, fetch, inbound = [], spoken, ...where }: RunOptions = {}) {
  const fixture = project({ messaging });
  seedRun(fixture.ledgerPath, seed, inbound);
  const [root, home] = [where.root ?? fixture.root, where.home ?? fixture.home];
  const out: string[] = [], error: string[] = [];
  const code = await main(argv, {
    root, home, env: environment, now: () => NOW, gh: noGh, systemctl: fixtureSystemctl, readStdin: async () => stdin, ...(where.wakeLedgerPath === undefined ? {} : { wakeLedgerPath: where.wakeLedgerPath }),
    ...(fetch === undefined ? { providers: providers ?? { telegram: () => provider } } : { fetch }),
    out: (line) => out.push(line), err: (line) => error.push(line), ...(spoken === undefined ? {} : { isSpoken: () => spoken }),
  });
  return { code, out: out.join("\n"), err: error.join("\n"), provider, ledger: readLedgerLines(defaultLedgerPath(home)).slice(inbound.length), ledgerPath: defaultLedgerPath(home) };
}

function seedRun(ledgerPath: string, seed: (world: FakeRowsWorld) => void, inbound: string[]): void {
  messagingHost(REPO, seed);
  if (inbound.length > 0) writePrivate(ledgerPath, inbound.map((messageRef) => `${JSON.stringify({ direction: "in", origin: "converse", messageRef, ackRef: "0", ts: "2026-10-02T14:00:00.000Z" })}\n`).join(""));
}

/**
 * @param argv the arguments the command passes to `systemctl`
 */
async function fixtureSystemctl(argv: string[]): Promise<string> {
  assertReadOnlySystemctl(argv);
  return "ActiveState=active\nLoadState=loaded\n";
}

/**
 * @param path the file to write
 * @param content the text to write to it
 */
function writePrivate(path: string, content: string) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content, { mode: PRIVATE_MODE });
  chmodSync(path, PRIVATE_MODE);
}

/**
 * A project and a home, as the command finds them: `<root>/.agent-org/project.json` and the secret files under `<home>/.config/agent-org/`.
 * @param options the project's settings
 * @param options.messaging `false` is a project that declares none
 */
export function project({ messaging = true }: { messaging?: boolean; } = {}) {
  const base = join(scratch, `case-${nextCase += 1}`);
  const [root, home] = [join(base, "root"), join(base, "home")];
  const declaration = { tracker: [{ key: "", repo: REPO }], ...(messaging ? { messaging: { provider: "telegram", tokenFile: "~/.config/agent-org/token", chairmanFile: "~/.config/agent-org/chairman.json" } } : {}) };
  writePrivate(join(root, ".agent-org", "project.json"), JSON.stringify(declaration));
  writePrivate(join(home, ".config", "agent-org", "token"), `${TOKEN}\n`);
  writePrivate(join(home, ".config", "agent-org", "chairman.json"), JSON.stringify({ userId: 7, chatId: CHAT_ID }));
  return { root, home, ledgerPath: defaultLedgerPath(home) };
}

