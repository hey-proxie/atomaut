// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the readers over host files handed to them as text; no disk, program or network
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostGhConfigDirectory } from "../../install/paths.ts";
import { codeHostSettingSaying } from "../../host-config/code-host-reading.ts";
import { providersOfText, resolveProviders } from "../providers/providers.ts";
import { ticketSettingsReader } from "./host-file-reading.ts";
import { parseTicketSettings } from "./settings-parse.ts";
import { uiPortOf } from "./ports.ts";
import { knownHostFile } from "./unknown-settings.ts";
import { unknownSettingSayer } from "./unknown-setting-notice.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

const KNOWN = { clones: { app: "/r/app" }, stateDir: "/s", tickets: { max: 2, idleFill: { perDay: 4 }, monitoring: { logs: "http://logs" },
  providers: { reviewer: { provider: "atomic", fallbackModel: "a-model" } } } };
const NEWER = { ...KNOWN, tickets: { ...KNOWN.tickets, newCore: 1, idleFill: { perDay: 4, newPart: 1 }, monitoring: { logs: "http://logs", newPart: 1 },
  providers: { reviewer: { provider: "atomic", fallbackModel: "a-model", newSetting: "x" } } } };

const read = (host: unknown, lines: string[] = [], say = unknownSettingSayer((line) => { lines.push(line); }, () => "v1.0.0")) =>
  ticketSettingsReader(say)({ ATOMAUT_HOST: "/h.json" }, () => JSON.stringify(host), "/home/a");

test("reads a host file with unknown plugin and core settings as the file without them, and says each once over two reads", () => {
  const lines: string[] = [];
  const say = unknownSettingSayer((line) => { lines.push(line); }, () => "v1.0.0");
  const first = read(NEWER, lines, say);
  read(NEWER, lines, say);
  assert.deepEqual(first, read(KNOWN));
  assert.equal((knownHostFile(NEWER).host as typeof KNOWN).tickets.providers.reviewer.fallbackModel, "a-model");
  assert.deepEqual(lines.map((line) => line.split("`", 2)[1]).toSorted(compareCodeUnits), ["tickets.idleFill.newPart", "tickets.monitoring.newPart", "tickets.newCore", "tickets.providers.reviewer.newSetting"]);
});

test("still refuses a known setting with a wrong value beside an unknown one", () => {
  assert.throws(() => read({ ...NEWER, tickets: { ...NEWER.tickets, max: "x" } }), /tickets\.max/);
});

test("the strict readers, which doctor and config judge with, still refuse the unknown plugin setting", () => {
  assert.throws(() => parseTicketSettings(NEWER), /newSetting|newPart/);
  assert.throws(() => resolveProviders(NEWER), /newSetting/);
});

test("the quiet readers keep what the file names beside an unknown setting", () => {
  const gh = { workers: "/g/workers" };
  const host = { tickets: { uiPort: 5000, providers: { codeHost: { provider: "github", gh, newSetting: 1 }, exposure: { provider: "local", newSetting: 1 } } } };
  assert.deepEqual(providersOfText(JSON.stringify(host)).blocks.codeHost.settings.gh?.value, gh);
  assert.equal(uiPortOf(host.tickets), 5000);
  assert.equal(hostGhConfigDirectory(JSON.stringify(host)), "/g/workers/gh");
  const lines: string[] = [];
  assert.deepEqual(codeHostSettingSaying(unknownSettingSayer((line) => { lines.push(line); }, () => "v1.0.0"))(host, "gh", "/h.json").value, gh);
  assert.equal(lines.length, 1);
});

test("a roll-back reads a file of a newer format, ignoring what it does not know", () => {
  const lines: string[] = [];
  assert.equal(read({ formatVersion: 99, clones: { app: "/r/app" }, tickets: { max: 2, fromTheFuture: true } }, lines).max, 2);
  assert.match(lines.join("\n"), /tickets\.fromTheFuture/);
});
