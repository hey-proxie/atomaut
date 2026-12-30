/**
 * The fixtures of the freshness tests: the store and transcript lines they write, and the scratch home a reading is taken in.
 */
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Effects } from "./freshness-effects.types.ts";
import type { RefusedEffects, SentEffects } from "./freshness-incident.types.ts";
import { areSessionsWorking } from "./freshness-program/sessions-working.ts";
import { storeFreshness } from "./freshness-program/store-freshness.ts";
import { transcriptRoots } from "./freshness-program/transcript-roots.ts";

export const MINUTE = 60 * 1000;
export const NOW = Date.parse("2026-10-10T12:00:00Z");
/**
 * A `turn` line; `transcript` is the key the store's turn carries for a Claude transcript (the file's name without `.jsonl`).
 * @param id the turn's id in the store
 * @param at the time of the turn, in milliseconds
 * @param transcript the transcript's key, when the turn has one
 */
export const turn = (id: string, at: number, transcript?: string) => JSON.stringify({ id, kind: "turn", at, ...(transcript !== undefined && { transcript }) });
export const other = (id: string, at: number) => JSON.stringify({ id, kind: "gh_call", at });
export const writeStore = (path: string, lines: string[]) => writeFileSync(path, `${lines.join("\n")}\n`);
/**
 * A transcript line. An `assistant` line carries `message.usage`, as Claude Code writes it, so the store builds a turn from it; a `user` line (a prompt or a tool's result) makes none. The working window's edge is the message's own time.
 * @param type whether the line is an assistant's or a user's
 * @param at the time the line was written, in milliseconds
 */
export const message = (type: "assistant" | "user", at: number) => JSON.stringify({ type, timestamp: new Date(at).toISOString(), uuid: `u${at}`, message: { role: type, content: "x", ...(type === "assistant" && { usage: { input_tokens: 1, output_tokens: 1 } }) } });
/**
 * An attachment's timestamp is not a message's, so it does not make a session working.
 * @param at the time the attachment is stamped, in milliseconds
 */
export const attachment = (at: number) => JSON.stringify({ type: "attachment", timestamp: new Date(at).toISOString(), attachment: { type: "total_tokens_reminder" } });
export const bookkeeping = () => [JSON.stringify({ type: "last-prompt", lastPrompt: "x", sessionId: "s" }), JSON.stringify({ type: "cost-state", sessionId: "s", totalCostUSD: 1 })];
export const setMtime = (path: string, at: number) => utimesSync(path, new Date(at), new Date(at));

/**
 * The store's reading in a fresh home whose one turn is `storeAge` old and whose transcript was last written `touchAge` ago.
 * @param storeAge the age of the store's one turn, in milliseconds
 * @param touchAge the age of the transcript's last write, in milliseconds
 */
export function readingAfter(storeAge: number, touchAge: number) {
  const fakeHome = home();
  writeStore(fakeHome.storePath, [turn("t1", NOW - storeAge)]);
  fakeHome.touch(touchAge);
  return fakeHome.read();
}

/**
 * A scratch home with one transcript (`session.jsonl`, so its turns are keyed `session`), and a store beside the cache directory the tool names. In a check, the store answers none of the transcript's owed messages until a test writes it a turn.
 */
export function home() {
  const directory = temporaryDirectory("freshness-");
  const claude = join(directory, ".claude", "projects", "-proj");
  mkdirSync(claude, { recursive: true });
  const transcript = join(claude, "session.jsonl");
  const storePath = join(directory, "store", "events.ndjson");
  mkdirSync(join(directory, "store"), { recursive: true });
  const touch = (ageMs: number, now = NOW) => { writeFileSync(transcript, `${[message("user", now - ageMs - 1000), message("assistant", now - ageMs)].join("\n")}\n`); setMtime(transcript, now - ageMs); };
  const working = (now = NOW) => areSessionsWorking({ roots: transcriptRoots(directory), now });
  const read = (now = NOW) => storeFreshness({ storePath, now, roots: transcriptRoots(directory) });
  return { dir: directory, claude, transcript, storePath, touch, working, read };
}

/**
 * The effects as a recorder, each of which can be made to refuse.
 * @param refuse which effects refuse: `comment` and `order` each make their effect throw
 * @param refuse.comment whether the comment effect refuses
 * @param refuse.order whether the order effect refuses
 */
export function recorder(refuse: RefusedEffects = {}) {
  const sent: SentEffects = { comment: [], order: [], log: [] };
  const effects: Effects = {
    comment: (body) => { if (refuse.comment) throw new Error("gh: HTTP 502"); sent.comment.push(body); },
    order: (text) => { if (refuse.order) throw new Error("prompt:session refused"); sent.order.push(text); },
    log: (line) => { sent.log.push(line); },
  };
  return { sent, effects, refuse };
}
