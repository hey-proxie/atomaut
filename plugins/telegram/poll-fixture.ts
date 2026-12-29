/**
 * Shared fixtures of the polling tests: a fake Telegram that records its requests, and a fresh state directory per test.
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

import type { FakeFetchInit } from "./index.types.ts";
import type { FakeTelegramOptions, FixtureUpdate,Reply, Request } from "./poll-fixture.types.ts";
import type { PostedBody, TelegramBody } from "./wire.types.ts";

export const TOKEN = "123456789:AAFk3x9Q-test_token_value_ZZ";
export const CHAIRMAN = Object.freeze({ userId: 4242, chatId: 4242 });
const scratch = mkdtempSync(join(tmpdir(), "messaging-poll-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
/** @returns a fresh directory, so no test reads another's lock, offset or ledger */
export const freshDirectory = (() => {
  let nextDirectory = 0;
  return (): string => {
    const path = join(scratch, `t${nextDirectory += 1}`);
    mkdirSync(path, { recursive: true });
    return path;
  };
})();
/**
 * Telegram as far as the listener can tell: `pending` is redelivered by every `getUpdates` until a later one's `offset` is past it, and an update of a type the request did not list is not sent, so a listener that stops asking for one stops seeing it.
 * `script` answers the first `getUpdates` calls instead (a failure, or a 409). After `stopAfter` calls the listener's signal is aborted, which is
 * how a test ends a loop that a real long poll would hold open; `arm(n)` does the same for the next `n` calls of a run after a restart.
 * @param [options] the fake's settings, all optional
 * @param options.updates the updates Telegram holds for the bot, in order
 * @param options.script the answers to the first `getUpdates` calls, a failure or a 409 among them
 * @param options.stopAfter the number of `getUpdates` calls after which the run's signal is aborted
 */
export function fakeTelegram({ updates = [], script = [], stopAfter = 1 }: FakeTelegramOptions = {}) {
  return new FakeTelegram(updates, script, stopAfter);
}

class FakeTelegram {
  readonly requests: Request[] = [];
  private pending: FixtureUpdate[];
  private polls = 0;
  private nextMessageId = 700;
  private stop = new AbortController();
  private stopAt: number;
  private readonly script: Reply[];
  fetch = async (url: string, init: FakeFetchInit) => {
    const method = url.split("/").pop() ?? "";
    const body = JSON.parse(init.body);
    this.requests.push({ method, body, url });
    if (method !== "getUpdates") return reply(200, { ok: true, result: method === "sendMessage" ? { message_id: this.nextMessageId += 1 } : true });
    return this.answerGetUpdates(body);
  };

  constructor(updates: FixtureUpdate[], script: Reply[], stopAfter: number) {
    this.pending = [...updates];
    this.script = script;
    this.stopAt = stopAfter;
  }

  get signal() { return this.stop.signal; }

  arm(calls: number) { this.stop = new AbortController(); this.stopAt = this.polls + calls; }

  calls(method: string): Request[] { return this.requests.filter((request) => request.method === method); }

  deliver(...more: FixtureUpdate[]) { this.pending.push(...more); }

  private answerGetUpdates({ offset, allowed_updates: asked }: PostedBody) {
    this.polls += 1;
    if (this.polls >= this.stopAt) this.stop.abort();
    const scripted = this.script.shift();
    if (Error.isError(scripted)) throw scripted;
    if (scripted !== undefined && scripted !== "ok") return reply(scripted.status, scripted.body);
    if (offset !== undefined) this.pending = this.pending.filter((each) => each.update_id >= offset);
    const isWanted = (each: FixtureUpdate) => asked === undefined || Object.keys(each).some((key) => key !== "update_id" && asked.includes(key));
    return reply(200, { ok: true, result: this.pending.filter(isWanted) });
  }
}

/**
 * @param status the HTTP status of the reply
 * @param body the JSON the reply carries
 */
export const reply = (status: number, body: TelegramBody) => ({ ok: status >= 200 && status < 300, status, json: async () => body, headers: { get: () => null } });

/**
 * A message from the chairman in their own private chat.
 * @param id the update id, also used as the message id
 * @param more the fields added to the message, overriding its defaults
 */
export function update(id: number, more: Record<string, unknown> = {}) {
  return { update_id: id, message: { message_id: id, from: { id: CHAIRMAN.userId }, chat: { id: CHAIRMAN.chatId, type: "private" }, text: `hello ${id}`, ...more } };
}
