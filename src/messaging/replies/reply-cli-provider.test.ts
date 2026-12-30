// @ts-check
import assert from "node:assert/strict";
import { chmodSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, describe, test } from "node:test";

import { forgetActivation } from "../../plugins/fakes/messages/messaging-world.test.support.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import { EXIT } from "./reply-cli/exit-codes.ts";
import { CHAT_ID, project, run, scratch, STAMP, TOKEN } from "./reply-cli-fixture.ts";
import type { FakeTelegram, FakeTelegramOptions, TelegramCall } from "./reply-cli-provider.types.ts";

after(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => forgetActivation());

function fakeTelegram({ ok = true }: FakeTelegramOptions = {}): FakeTelegram {
  const calls: TelegramCall[] = [];
  const fetchImpl: typeof fetch = (async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return Response.json(ok ? { ok: true, result: { message_id: 555 } } : { ok: false, error_code: 400, description: "bad request" }, { status: ok ? 200 : 400 });
  });
  return { fetch: fetchImpl, calls };
}

describe("the real Telegram provider, built from the configured secret files, with a fake `fetch`", () => {

  test("one sendMessage to the chairman's chat as a reply, carrying the token; exit 0 and the ledger holds Telegram's message id", async () => {
    const telegram = fakeTelegram();
    const { code, ledger } = await run(["Row {{issue:3071.state}}", "--to", "77"], { fetch: telegram.fetch, inbound: ["77"] });
    assert.equal(code, EXIT.ok);
    assert.equal(telegram.calls.length, 1);
    assert.equal(telegram.calls[0].url, `https://api.telegram.org/bot${TOKEN}/sendMessage`);
    assert.deepEqual(
      { chat_id: telegram.calls[0].body.chat_id, text: telegram.calls[0].body.text, reply: telegram.calls[0].body.reply_parameters?.message_id },
      { chat_id: CHAT_ID, text: `Row open\n\n${STAMP}`, reply: 77 },
    );
    assert.deepEqual(ledger.map(({ status, providerMessageId }) => ({ status, providerMessageId })), [{ status: "replied", providerMessageId: "555" }]);
  });

  test("Telegram refusing the send is `failed`: exit 1, the token is nowhere in what was printed", async () => {
    const { code, err } = await run(["Row {{issue:3071.state}}"], { fetch: fakeTelegram({ ok: false }).fetch });
    assert.equal(code, EXIT.failed);
    assert.match(err, /400 bad request/);
    assert.doesNotMatch(err, new RegExp(TOKEN));
  });

  test("a token file that is not private is refused (exit 2) before any request, and nothing is written", async () => {
    const telegram = fakeTelegram();
    const fixture = project();
    chmodSync(join(fixture.home, ".config", "agent-org", "token"), 0o644);
    const { code, err, ledgerPath } = await run(["Row {{issue:3071.state}}"], { fetch: telegram.fetch, ...fixture });
    assert.equal(code, EXIT.refused);
    assert.match(err, /mode 0644/);
    assert.deepEqual(telegram.calls, []);
    assert.equal(existsSync(ledgerPath), false);
  });
});
const spokenProvider = (capabilities: Record<string, unknown> = {}) => createFakeProvider({ capabilities: { spoken: true, ...capabilities } });

describe("HEY-68: `chairman:reply` over a spoken provider", () => {
  const TEXT = "{{ready.count}} rows are ready, see https://example.test/board.";
  
  test("is sent the spoken text, and a written provider today's", async () => {
    const spoken = await run([TEXT], { provider: spokenProvider() });
    assert.equal(spoken.code, EXIT.ok, spoken.err);
    assert.equal(spoken.provider.sent[0].text, "2 rows are ready, see.");
    const written = await run([TEXT]);
    assert.equal(written.provider.sent[0].text, `2 rows are ready, see https://example.test/board.\n\n${STAMP}`);
  });

  test("is held to a spoken provider's maxText, and a written one's longer maxText does not lengthen a reply", async () => {
    const short = await run([TEXT], { provider: spokenProvider({ maxText: 10 }) });
    assert.equal(short.code, EXIT.refused);
    assert.match(short.err, /over the 10 a spoken reply may be/);
    const long = "a".repeat(5000);
    const written = await run([long], { provider: createFakeProvider({ capabilities: { maxText: 20_000 } }) });
    assert.equal(written.code, EXIT.refused);
    assert.match(written.err, /over the 4096 the provider carries/);
  });

  test("`--dry-run` prints the spoken text for a provider its manifest says is spoken", async () => {
    const provider = spokenProvider();
    const { code, out } = await run(["--dry-run", TEXT], { provider, spoken: true });
    assert.equal(code, EXIT.ok);
    assert.match(out, /would send:\n2 rows are ready, see\.\n/);
    assert.deepEqual(provider.sent, []);
  });
});

describe("HEY-68: a provider that states no capabilities", () => {
  test("is still sent to", async () => {
    const provider = createFakeProvider();
    const result = await run(["All quiet."], { provider: { ...provider, capabilities: undefined as unknown as typeof provider.capabilities } });
    assert.equal(result.code, EXIT.ok, result.err);
  });
});
