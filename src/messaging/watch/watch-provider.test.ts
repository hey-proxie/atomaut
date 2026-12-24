// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: prepareContext -- `main` reaches `requestActions` (buttons only); `converse.ts` loads `prompt-session.ts` and `wake.ts` on first use, which no run here makes
// @ts-check

import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { readLedgerLines } from "../ledger/ledger.ts";
import { defaultLedgerPath } from "../ledger/state.ts";
import { main } from "../watch.ts";

const REPO = "a11ign/a11ign";
const TOKEN = "123456789:AAFk3x9Q-test_token_value_ZZ";
const CHAT_ID = 4242;
const CHANNEL_CHAT_ID = -1001234567890;
const OWNER_ONLY = 0o600;
const GROUP_READABLE = 0o644;
const EXIT = { ok: 0, failed: 1 };
const NOW = Date.parse("2026-10-02T09:00:00Z");

const scratch = mkdtempSync(join(tmpdir(), "messaging-watch-provider-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/**
 * A GitHub reader with one row labelled for the chairman, which the watch no longer turns into a request. The summary is the only thing these runs send,
 * and a release would need the host's own `gh`, because `main` hands `releaseRepos` none to a caller that injects `github`.
 */
const github = ({
  issuesLabelled: async (query: { label: string; }) => (query.label === "needs:chairman"
    ? [{ number: 2885, title: "Row 2885 needs a decision", url: `https://github.com/${REPO}/issues/2885`, comments: [] }] : []),
  issueComments: async () => [],
  mergedPullsSince: async () => [],
  redPulls: async () => [],
});

/**
 * Runs `main` over a host built with `options`, with a fresh fake Telegram: the Telegram, and what the run returned.
 * @param options the arguments for `host`
 */
async function runHost(options: Parameters<typeof host>[0]) {
  const world = host(options);
  const telegram = fakeTelegram();
  const result = await run(world, telegram.fetchImpl);
  return { telegram, result };
}

/**
 * Runs `main` over the checkout and home, with no `providers` argument, so the shipped registry is used. The clock is 10:00 London on 2026-10-02, past the 08:00 summary time, so a declared summary is due.
 * @param world the checkout and the home `host` built
 * @param world.root the checkout's directory
 * @param world.home the home directory holding the secrets
 * @param fetchImpl the network, which records what Telegram would have received
 */
async function run({ root, home }: { root: string; home: string; }, fetchImpl: typeof fetch) {
  const sink = { out: ([]), err: ([]) };
  const code = await main({ root, home, env: { GH_CONFIG_DIR: "/x/gh" }, github, fetch: fetchImpl, now: () => NOW, out: (line) => sink.out.push(line), err: (line) => sink.err.push(line) });
  return { code, ...sink, lines: [...sink.out, ...sink.err].join("\n") };
}

/** A Telegram that answers every `sendMessage`. `requests` is the URLs it received and `bodies` the payloads. */
function fakeTelegram() {
  const requests: string[] = ([]);
  const bodies: any[] = ([]);
  const fetchImpl = ((async (url: string, init: { body?: string; }) => {
    requests.push(url);
    bodies.push(JSON.parse(init?.body ?? "{}"));
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ ok: true, result: { message_id: requests.length } }), text: async () => "" };
  }));
  return { requests, bodies, fetchImpl };
}

/**
 * A checkout whose `messaging` key is on, and a home holding the two files that key names.
 * `summary` is the opt-in key, absent unless given. `announcements` declares `messaging.announcementsFile` and, unless `written` is false, writes that file.
 * @param options the parts of the checkout to change, all optional
 * @param options.tokenMode the mode of the token file
 * @param options.paired whether the chairman file is written
 * @param options.summary the `messaging.summary` key, absent unless given
 * @param options.summary.at the local time the summary is due
 * @param options.summary.timezone the timezone that time is in
 * @param options.announcements the announcements channel file, absent unless given
 * @param options.announcements.content what the channel file holds
 * @param options.announcements.mode the mode of the channel file
 * @param options.announcements.written whether the channel file is written
 * @returns the checkout's `root` and the `home` holding the secrets
 */
function host({ tokenMode = OWNER_ONLY, paired = true, summary = undefined, announcements = undefined }: {
    tokenMode?: number; paired?: boolean; summary?: { at?: string; timezone?: string; }; announcements?: { content?: string; mode?: number; written?: boolean; };
} = {}): { root: string; home: string; } {
  const root = mkdtempSync(join(scratch, "root-"));
  const home = mkdtempSync(join(scratch, "home-"));
  mkdirSync(join(root, ".agent-org"));
  const messaging = {
    provider: "telegram", tokenFile: "~/.config/agent-org/telegram-token", chairmanFile: "~/.config/agent-org/telegram-chairman",
    ...(announcements === undefined ? {} : { announcementsFile: "~/.config/agent-org/telegram-announcements" }),
    ...(summary === undefined ? {} : { summary }),
  };
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ tracker: [{ key: "", repo: REPO }], messaging }));
  const secrets = join(home, ".config", "agent-org");
  mkdirSync(secrets, { recursive: true });
  writeFileSync(join(secrets, "telegram-token"), `${TOKEN}\n`);
  chmodSync(join(secrets, "telegram-token"), tokenMode);
  if (paired) {
    writeFileSync(join(secrets, "telegram-chairman"), JSON.stringify({ userId: CHAT_ID, chatId: CHAT_ID }));
    chmodSync(join(secrets, "telegram-chairman"), OWNER_ONLY);
  }
  if (announcements !== undefined && announcements.written !== false) {
    writeFileSync(join(secrets, "telegram-announcements"), announcements.content ?? `${CHANNEL_CHAT_ID}\n`);
    chmodSync(join(secrets, "telegram-announcements"), announcements.mode ?? OWNER_ONLY);
  }
  return { root, home };
}

describe("main with the registry it SHIPS (no `providers` argument)", () => {
  test("it builds the Telegram provider from the two files and sends: the request goes to /sendMessage, and the token is in no line it writes", async () => {
    const world = host({ summary: {} });
    const telegram = fakeTelegram();
    const result = await run(world, telegram.fetchImpl);
    assert.equal(result.code, EXIT.ok, result.lines);
    assert.ok(telegram.requests.length >= 1, "something was sent: the declared summary is due");
    for (const url of telegram.requests) assert.match(url, /\/sendMessage$/);
    assert.ok(telegram.requests[0].includes(`/bot${TOKEN}/`), "the token is in the URL by Telegram's design, and so it is the only place");
    assert.doesNotMatch(result.lines, new RegExp(TOKEN.split(":")[1]), "no line carries the token");
    assert.ok(readLedgerLines(defaultLedgerPath(world.home)).length >= 1, "the delivery was recorded");
  });

  test("a token file at mode 0644 is refused with a line naming the file, exit 1, nothing fetched, the token in no line", async () => {
    const { telegram, result } = await runHost({ tokenMode: GROUP_READABLE });
    assert.equal(result.code, EXIT.failed);
    assert.match(result.err.join("\n"), /telegram-token/);
    assert.doesNotMatch(result.lines, new RegExp(TOKEN.split(":")[1]));
    assert.equal(telegram.requests.length, 0);
  });

  test("a checkout never paired is refused with a line naming the chairman file, exit 1, nothing fetched", async () => {
    const { telegram, result } = await runHost({ paired: false });
    assert.equal(result.code, EXIT.failed);
    assert.match(result.err.join("\n"), /telegram-chairman/);
    assert.equal(telegram.requests.length, 0);
  });
});

describe("main with the registry it SHIPS sends an announcement to the channel when `messaging.announcementsFile` is declared (#603)", () => {
  async function assertRefusedNamingTheFile(announcements: NonNullable<Parameters<typeof host>[0]>["announcements"], label: string): Promise<string[]> {
    const { code, chats, err } = await chatsOf(host({ summary: {}, announcements }));
    assert.equal(code, EXIT.failed, label);
    assert.match(err.join("\n"), /telegram-announcements/, label);
    assert.deepEqual(chats, [], `nothing went to the chairman's chat instead: ${label}`);
    return err;
  }

  async function chatsOf(world: { root: string; home: string; }) {
    const telegram = fakeTelegram();
    const result = await run(world, telegram.fetchImpl);
    return { code: result.code, chats: telegram.bodies.map((body) => body.chat_id), lines: result.lines, err: result.err };
  }

  test("the summary goes to the channel's chat id, and the chairman's chat gets none of it", async () => {
    const { code, chats, lines } = await chatsOf(host({ summary: {}, announcements: {} }));
    assert.equal(code, EXIT.ok, lines);
    assert.deepEqual(chats, [CHANNEL_CHAT_ID], "exactly the one summary was sent, and to the channel");
  });

  test("CONTROL: the same run with `announcementsFile` absent sends it to the chairman's chat", async () => {
    const { code, chats, lines } = await chatsOf(host({ summary: {} }));
    assert.equal(code, EXIT.ok, lines);
    assert.deepEqual(chats, [CHAT_ID], "this is what the channel test above must differ from, so it is not a run that sent nothing");
  });

  test("a file that holds no integer is refused naming the file, exit 1, nothing fetched, and is never read as \"no channel\"", async () => {
    for (const content of ["not-a-chat-id\n", "-100123 456\n", "1.5\n", "0\n", "1e3\n", "{\"chatId\":-1001}\n"]) {
      const err = await assertRefusedNamingTheFile({ content }, JSON.stringify(content));
      assertNotQuoted(err, content);
    }
  });

  test("a file at mode 0644, or one that is declared and not there, is refused naming the file, exit 1, nothing fetched", async () => {
    for (const announcements of [{ mode: GROUP_READABLE }, { written: false }]) await assertRefusedNamingTheFile(announcements, JSON.stringify(announcements));
  });
});

/**
 * The keys of the `summary:` lines in the ledger.
 * @param home the home directory the ledger is in
 */
function summaryKeys(home: string): string[] {
  return readLedgerLines(defaultLedgerPath(home)).map((line) => String(line.key)).filter((key) => key.startsWith("summary:"));
}

describe("the daily summary is opt-in: absent means off (#3410, chairman 2026-10-04)", () => {
  test("a config with no `summary` key sends NO summary, though 08:00 London has passed (fails on the code that defaulted to it)", async () => {
    const world = host();
    const telegram = fakeTelegram();
    const result = await run(world, telegram.fetchImpl);
    assert.equal(result.code, EXIT.ok, result.lines);
    assert.deepEqual(telegram.requests, [], "nothing at all was sent");
    assert.deepEqual(summaryKeys(world.home), []);
    const declared = host({ summary: {} });
    const control = fakeTelegram();
    assert.equal((await run(declared, control.fetchImpl)).code, EXIT.ok);
    assert.equal(control.requests.length, 1, "POSITIVE CONTROL: the same run with a summary declared sends it, so the empty list above is not an unrun watcher");
  });

  test("a config WITH `summary` sends exactly one per local date, and it is silent (the control that keeps the opt-in from being deleted)", async () => {
    const world = host({ summary: { at: "08:00", timezone: "Europe/London" } });
    const telegram = fakeTelegram();
    await run(world, telegram.fetchImpl);
    await run(world, telegram.fetchImpl);
    assert.deepEqual(summaryKeys(world.home), ["summary:2026-10-02"], "one key, though the watcher ran twice on that date");
    const silent = telegram.bodies.filter((body) => body.disable_notification === true);
    assert.equal(silent.length, 1, "exactly one message was sent silent, and it is the summary");
  });

  test("a summary key before its time sends nothing yet, and `{}` declares the 08:00 London one", async () => {
    const early = host({ summary: { at: "23:59", timezone: "Europe/London" } });
    await run(early, fakeTelegram().fetchImpl);
    assert.deepEqual(summaryKeys(early.home), [], "declared but not yet due");
    const declared = host({ summary: {} });
    await run(declared, fakeTelegram().fetchImpl);
    assert.deepEqual(summaryKeys(declared.home), ["summary:2026-10-02"]);
  });

  test("a malformed `summary` is still refused, and nothing is sent", async () => {
    const world = host({ summary: { at: "8am" } });
    const telegram = fakeTelegram();
    const result = await run(world, telegram.fetchImpl);
    assert.equal(result.code, 2);
    assert.match(result.err.join("\n"), /messaging\.summary\.at/);
    assert.equal(telegram.requests.length, 0);
  });
});

function assertNotQuoted(err: string[], content: string) {
  const words = err.join("\n").split(/\s+/).filter((word) => !word.includes("telegram-announcements"));
  assert.ok(!words.some((word) => word.replace(/[^\w.-]/g, "") === content.trim().replace(/[^\w.-]/g, "")), `the refusal quotes none of what the file held: ${err.join(" | ")}`);
}
