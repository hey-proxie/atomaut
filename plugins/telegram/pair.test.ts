// @ts-check
/**
 * Nothing waits and nothing reaches a network.
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { EXIT, main, USAGE } from "../../src/messaging/providers/pair-program.ts";
import { createSecret, redactingFetch } from "../../src/messaging/providers/secret.ts";
import type { FakeFetchInit } from "./index.types.ts";
import { createPairingSession, generateCode, PAIRING_TTL_MS, REFUSAL, runPairing as run, writeChairmanFile } from "./pair.ts";
import type { ChairmanFile, HarnessOptions, MainRunner, MessageOptions, RecordedPoll } from "./pair.types.ts";
import type { AsyncAction, ThrownBy, ThrownError } from "./send.types.ts";

/**
 * The pairing run, given the core's `redactingFetch` that a plugin receives in `deps.messaging`.
 * @param options the run's options, without `redactingFetch`, which this supplies
 */
const runPairing = (options: Omit<Parameters<typeof run>[0], "redactingFetch">) => run({ ...options, redactingFetch });

/** A fetch that answers every call with a 409: another poller holds the bot. */
const conflictFetch = ((async () => ({ ok: false, status: 409, json: async () => ({ ok: false, error_code: 409, description: "Conflict: terminated by other getUpdates request" }) })));

/**
 * The error a promise rejected with, failing the test if it did not reject.
 * @param action the action expected to reject
 */
async function rejectionOf(action: AsyncAction): Promise<ThrownError> {
  const thrown = await thrownBy(action);
  if (thrown === null) return assert.fail("expected a rejection");
  assert.ok(Error.isError(thrown.error), "what was thrown is an Error");
  return thrown.error;
}

/**
 * What `action` threw, or null when it threw nothing.
 * @param action the action run
 */
async function thrownBy(action: AsyncAction): Promise<ThrownBy> {
  try {
    await action();
    return null;
  } catch (error) {
    return { error };
  }
}

const TOKEN = "123456789:AAFk3x9Q-test_token_value_ZZ";
const CODE = "K7M2QX9P4A";
const START = Date.parse("2026-10-02T10:00:00Z");
const MINUTE = 60_000;
const OWNER_ONLY = 0o600;

const scratch = mkdtempSync(join(tmpdir(), "messaging-pair-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const freshRunName = (() => {
  let nextDirectory = 0;
  return (): string => `run-${nextDirectory += 1}`;
})();

function message({ id = 11, chat = id, type = "private", text, updateId }: MessageOptions) {
  return { update_id: updateId, message: { message_id: updateId, from: { id, is_bot: false }, chat: { id: chat, type }, text } };
}

/**
 * A pairing run on a clock the test owns. `batches` are what successive `getUpdates` calls return; a call after the script ends returns
 * nothing, and every sleep moves the clock, so a run with no correct code reaches its expiry instead of waiting for it.
 * The directory is a real temp directory, so the file mode a test asserts is the one the operating system gave.
 * @param [options] the run's settings, all optional
 * @param options.batches the answers to successive `getUpdates` calls, each a list of updates or an Error
 * @param options.ttlMs the pairing's time limit in milliseconds
 * @param options.onCall a hook run on each `getUpdates` call, given the call number and the clock
 */
function harness({ batches = [], ttlMs, onCall }: HarnessOptions = {}) {
  let at = START;
  const clock = { now: () => at, advance: (ms: number) => { at += ms; } };
  const directory = join(scratch, freshRunName());
  const chairmanFile = join(directory, "telegram-chairman");
  const requests: RecordedPoll[] = [];
  const printed: string[] = [];
  const script = [...batches];
  const fetchImpl = ((async (url: string, init: FakeFetchInit) => {
    requests.push({ url, ...JSON.parse(init.body) });
    onCall?.(requests.length, clock);
    const next = script.shift() ?? [];
    if (Error.isError(next)) throw next;
    return { ok: true, status: 200, json: async () => ({ ok: true, result: next }) };
  }));
  const run = () => runPairing({
    token: createSecret(TOKEN), chairmanFile, fetch: fetchImpl, now: clock.now, ttlMs, code: CODE,
    sleep: async (ms) => { clock.advance(ms); }, print: (line) => { printed.push(line); },
  });
  return { run, clock, chairmanFile, directory, requests, printed };
}

/**
 * @param file the chairman file to read
 * @returns the user id, chat id and time it was paired
 */
const readChairman = (file: string): ChairmanFile => JSON.parse(readFileSync(file, "utf8"));

test("done-when 5: the right code from a sender writes chairmanFile, mode 0600, with that sender's user id and chat id", async () => {
  const pairing = harness({ batches: [[message({ id: 5150, chat: 5150, text: `/pair ${CODE}`, updateId: 900 })]] });
  const result = await pairing.run();
  assert.deepEqual(result, { paired: true, userId: 5150, chatId: 5150 });
  assert.equal(statSync(pairing.chairmanFile).mode & 0o777, OWNER_ONLY);
  const written = readChairman(pairing.chairmanFile);
  assert.equal(written.userId, 5150);
  assert.equal(written.chatId, 5150);
  assert.equal(written.pairedAt, new Date(START).toISOString());
  assert.ok(pairing.printed[0].includes(`/pair ${CODE}`), "the host did not print the code to send");
});

test("the file is 0600 under a permissive umask, replaces an older one, and leaves no temporary file beside it", () => {
  const { directory, chairmanFile } = harness();
  writeTwiceUnderOpenUmask(chairmanFile);
  assert.equal(statSync(chairmanFile).mode & 0o777, OWNER_ONLY);
  assert.equal(readChairman(chairmanFile).userId, 3);
  assert.deepEqual(readdirSync(directory), ["telegram-chairman"]);
});

/** Writes the chairman file at `path` twice, with a umask that would leave a new file open to everyone. */
function writeTwiceUnderOpenUmask(path: string): void {
  const previous = process.umask(0);
  try {
    writeChairmanFile(path, { userId: 1, chatId: 2 }, { now: () => START });
    writeChairmanFile(path, { userId: 3, chatId: 4 }, { now: () => START });
  } finally {
    process.umask(previous);
  }
}

test("done-when 5: a wrong code writes nothing and says why, and does not stop the right sender from pairing afterwards", async () => {
  const wrong = harness({ batches: [[message({ id: 666, text: "/pair AAAAAAAAAA", updateId: 1 })]], ttlMs: 2 * MINUTE });
  const refused = await wrong.run();
  assert.equal(refused.paired, false);
  assert.equal(existsSync(wrong.chairmanFile), false);
  assert.ok(wrong.printed.some((line) => line.includes(REFUSAL.wrong) && line.includes("nothing was written")), wrong.printed.join("\n"));
  assert.ok(wrong.printed.every((line) => !line.includes("AAAAAAAAAA")), "the stranger's guess was echoed");

  const afterwards = harness({ batches: [[message({ id: 666, text: "/pair AAAAAAAAAA", updateId: 1 })], [message({ id: 5150, text: `/pair ${CODE}`, updateId: 2 })]] });
  assert.deepEqual(await afterwards.run(), { paired: true, userId: 5150, chatId: 5150 });
  assert.equal(readChairman(afterwards.chairmanFile).userId, 5150, "the wrong sender's ids were recorded");
});

test("done-when 5: an expired code writes nothing and says so, even when it is the right code", async () => {
  const late = harness({
    batches: [[], [message({ text: `/pair ${CODE}`, updateId: 3 })]],
    onCall: (call, clock) => { if (call === 2) clock.advance(PAIRING_TTL_MS + 1); },
  });
  const result = await late.run();
  assert.deepEqual(result, { paired: false, reason: REFUSAL.expired });
  assert.equal(existsSync(late.chairmanFile), false);
  assert.ok(late.printed.some((line) => line.includes(REFUSAL.expired)));
});

test("an expired session refuses BEFORE comparing the code: a late guess learns 'expired', never 'wrong'", () => {
  let at = START;
  const session = createPairingSession({ code: CODE, now: () => at });
  at += PAIRING_TTL_MS;
  const verdict = session.attempt(message({ text: "/pair NOTTHECODE", updateId: 1 }));
  assert.deepEqual(verdict, { outcome: "refused", reason: REFUSAL.expired });
  const rightOne = createPairingSession({ code: CODE, now: () => at });
  at += PAIRING_TTL_MS - 1;
  assert.equal(rightOne.attempt(message({ text: `/pair ${CODE}`, updateId: 2 })).outcome, "paired", "the code was refused one millisecond before it expires");
});

test("done-when 5: a reused code writes nothing: the session pairs once, and two correct codes in one batch pair the first sender only", async () => {
  const session = createPairingSession({ code: CODE, now: () => START });
  assert.equal(session.attempt(message({ id: 1, text: `/pair ${CODE}`, updateId: 1 })).outcome, "paired");
  assert.deepEqual(session.attempt(message({ id: 1, text: `/pair ${CODE}`, updateId: 2 })), { outcome: "refused", reason: REFUSAL.used });
  assert.deepEqual(session.attempt(message({ id: 2, text: `/pair ${CODE}`, updateId: 3 })), { outcome: "refused", reason: REFUSAL.used });

  const race = harness({ batches: [[message({ id: 111, text: `/pair ${CODE}`, updateId: 1 }), message({ id: 222, text: `/pair ${CODE}`, updateId: 2 })]] });
  const raced = await race.run();
  assert.equal(raced.paired, true);
  assert.equal(readChairman(race.chairmanFile).userId, 111, "the second sender displaced the first");
  assert.ok(race.printed.some((line) => line.includes(REFUSAL.used)));
});

test("a /pair from a group, and messages that are not /pair at all, are not accepted; the group one is refused with its reason", async () => {
  const group = harness({ batches: [[message({ id: 5150, chat: -100, type: "supergroup", text: `/pair ${CODE}`, updateId: 1 })]], ttlMs: MINUTE });
  const grouped = await group.run();
  assert.equal(grouped.paired, false);
  assert.equal(existsSync(group.chairmanFile), false);
  assert.ok(group.printed.some((line) => line.includes(REFUSAL.notPrivate)));

  const chatter = harness({ batches: [[message({ text: "hello", updateId: 1 }), message({ text: `${CODE}`, updateId: 2 }), message({ text: `please /pair ${CODE}`, updateId: 3 }), { update_id: 4, edited_message: {} }]], ttlMs: MINUTE });
  const chattered = await chatter.run();
  assert.equal(chattered.paired, false);
  assert.ok(chatter.printed.every((line) => !/refused/.test(line)), "ordinary chat was reported as a refused pairing");
});

test("the /pair@botname form works, a trailing space is allowed, and the code must match whole (a prefix or a longer string is wrong)", () => {
  const outcomeOf = (text: string) => {
    const session = createPairingSession({ code: CODE, now: () => START });
    return session.attempt(message({ text, updateId: 1 })).outcome;
  };
  assert.equal(outcomeOf(`/pair@my_bot ${CODE} `), "paired");
  assert.equal(outcomeOf(`/pair ${CODE.slice(0, -1)}`), "refused");
  assert.equal(outcomeOf(`/pair ${CODE}Z`), "refused");
  assert.equal(outcomeOf(`/pair ${CODE.toLowerCase()}`), "refused");
});

test("updates are acknowledged by offset as they are read, and the batch with /pair is confirmed so the listener never sees it", async () => {
  const pairing = harness({ batches: [[message({ text: "hi", updateId: 40 })], [message({ text: `/pair ${CODE}`, updateId: 41 })]] });
  await pairing.run();
  assert.deepEqual(pairing.requests.map((request) => request.offset), [undefined, 41, 42]);
  assert.equal(pairing.requests.at(-1)?.timeout, 0, "the confirming call must not long-poll");
  assert.ok(pairing.requests.every((request) => request.url.endsWith("/getUpdates") && JSON.stringify(request.allowed_updates) === '["message"]'));
});

test("the token is in no thrown or printed string when getUpdates fails (its URL carries it), and a 409 says another poller is running", async () => {
  const cause = new Error(`connect failed: https://api.telegram.org/bot${TOKEN}/getUpdates`);
  const down = harness({ batches: [new TypeError(`fetch failed for https://api.telegram.org/bot${TOKEN}/getUpdates`, { cause })] });
  const error = await rejectionOf(() => down.run());
  assert.deepEqual([error.message, String(error.stack), ...down.printed].filter((text) => text.includes(TOKEN) || text.includes("AAFk3x9Q")), []);
  assert.match(error.message, /connect failed/, "the scrub dropped the whole message, so 'no token' proves nothing");
  assert.equal(error.cause, undefined);

  const conflict = harness();
  const clash = await rejectionOf(() => runPairing({ token: createSecret(TOKEN), chairmanFile: conflict.chairmanFile, fetch: conflictFetch, print: () => {}, code: CODE }));
  assert.match(clash.message, /409/);
  assert.match(clash.message, /another process is polling/);
});

test("a code is ten characters from an alphabet without look-alikes, and two codes differ", () => {
  const codes = Array.from({ length: 50 }, () => generateCode());
  for (const code of codes) assert.match(code, /^[2-9A-HJKMNP-Z]{10}$/);
  assert.ok(new Set(codes).size > 45, "codes repeat");
  assert.ok(!/[01OIL]/.test(codes.join("")));
});

test("a session refuses an empty code, so 'every guess matches' cannot be configured", () => {
  assert.throws(() => createPairingSession({ code: "", now: () => START }), /non-empty/);
});

test("a11ign/agent-org#513: --help and an unknown flag print and exit before the config is read or Telegram is asked; a plain run reaches the fake", async () => {
  const home = join(scratch, "help-home");
  const root = join(scratch, "help-root");
  const secrets = join(home, ".config", "agent-org");
  mkdirSync(secrets, { recursive: true, mode: 0o700 });
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  writeFileSync(join(secrets, "telegram-token"), `${TOKEN}\n`, { mode: OWNER_ONLY });
  const messaging = { provider: "telegram", tokenFile: "~/.config/agent-org/telegram-token", chairmanFile: "~/.config/agent-org/chairman.json" };
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ schema: 1, messaging }));

  const run = async (argv: string[]) => {
    const requested: string[] = [];
    const out: string[] = [];
    const error: string[] = [];
    const fetchImpl = ((async (url: string) => {
      requested.push(url.replace(TOKEN, "<token>"));
      throw new Error("Telegram was reached");
    }));
    const code = await main(argv, { fetch: fetchImpl, home, out: (line) => { out.push(line); }, err: (line) => { error.push(line); } });
    return { code, requested, out, err: error };
  };

  const control = await run([`--root=${root}`]);
  assert.deepEqual(control.requested, ["https://api.telegram.org/bot<token>/getUpdates"], `a plain run did not reach the fake: ${control.err.join("\n")}`);
  assert.equal(control.code, EXIT.notPaired);
  assert.match(control.out[0], /^Send this to your bot within 10 minutes/, "the plain run printed no code: it is not the run it is meant to be the control for");

  for (const argv of [["--help"], ["-h"], [`--root=${root}`, "--help"], ["--help", `--root=${root}`]]) await assertUsageOnly(run, argv);
  for (const argv of [["--no-such-flag"], [`--root=${root}`, "--no-such-flag"], ["--no-such-flag", "--help"], ["stray"]]) await assertFlagRefused(run, argv);
  assert.ok(!existsSync(join(secrets, "chairman.json")), "a flag refused or answered still wrote the chairman file");
});

/** Checks that `run` refuses `argv` by name, prints no code and reaches nothing. */
async function assertFlagRefused(run: MainRunner, argv: string[]): Promise<void> {
  const refused = await run(argv);
  assert.deepEqual(refused.requested, [], `${argv.join(" ")} reached Telegram`);
  assert.deepEqual(refused.out, [], `${argv.join(" ")} printed a pairing code`);
  assert.match(refused.err.join("\n"), argv.includes("--no-such-flag") ? /--no-such-flag/ : /stray/);
  assert.match(refused.err.join("\n"), /usage: messaging:pair/);
  assert.equal(refused.code, EXIT.refused, `${argv.join(" ")} did not exit with the refused code`);
}

/** Checks that `run` with `argv` prints the usage, exits 0 and reaches nothing. */
async function assertUsageOnly(run: MainRunner, argv: string[]): Promise<void> {
  const help = await run(argv);
  assert.deepEqual(help.requested, [], `${argv.join(" ")} reached Telegram`);
  assert.deepEqual(help.out, [USAGE], `${argv.join(" ")} did not print the usage`);
  assert.deepEqual(help.err, []);
  assert.equal(help.code, EXIT.paired, `${argv.join(" ")} did not exit 0`);
}
