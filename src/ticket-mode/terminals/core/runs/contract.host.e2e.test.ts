/**
 * HEY-697's contract over hc's implementation, on the pinned real hc with a fixture program in Claude's place (HEY-698). It needs the pinned archive
 * (`ATOMAUT_HC_ARCHIVE`) and `ATOMAUT_HOST_TESTS=1`; `.github/workflows/herdr-core.yml` runs it.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { present } from "../../../../lib/present.ts";
import { contractCases } from "../../contract-cases.test.support.ts";
import type { Subject, Typed } from "../../contract-cases.test.support.types.ts";
import type { StartOrder, Terminals } from "../../index.types.ts";
import { coreTerminals } from "./core-terminals.ts";
import type { CoreHost } from "./index.types.ts";
import { proxyOf } from "./proxy.test.support.ts";
import { board, realCore, waitFor } from "./real-core.test.support.ts";
import type { Holds, Report, Undo } from "./real-core.test.support.types.ts";

const isOn = process.env.ATOMAUT_HOST_TESTS === "1";
const PLANTED = "planted-credential-of-another-repository";
const SETTLE_MS = 400;
const DIALOG = readFileSync(new URL("../../../fixtures/pane/safety-rm.txt", import.meta.url), "utf8");
const ESCAPE = String.fromCodePoint(27);
const FULL_SCREEN = ["1049", "1000", "1006"].map((mode) => `${ESCAPE}[?${mode}h`).join("");
const PASTE = new RegExp(String.raw`${ESCAPE}\[200~([\s\S]*?)${ESCAPE}\[201~\r`, "gu");
const KEY = new RegExp(String.raw`${ESCAPE}\[B|\r|.`, "gu");
const KEY_NAMES: Readonly<Record<string, string>> = { [`${ESCAPE}[B`]: "down", "\r": "enter" };

const real = isOn ? await realCore({ OTHER_REPOSITORY_TOKEN: PLANTED }) : null;
const made: Undo[] = [];

after(async () => {
  for (const undo of made) undo();
  await real?.stop();
});

async function coreSubject(): Promise<Subject> {
  const { proxy, own, terminals } = await onCore();
  const draw = async (pane: string, screen: string): Promise<void> => {
    writeFileSync(path.join(own.folder, "screen"), screen);
    await waitFor("the screen", async () => shows(terminals, pane, lastLineOf(screen)));
  };
  return {
    terminals,
    refuseStart: () => proxy.onNextRun("refuse"),
    loseStart: (isAgentUp) => proxy.onNextRun(isAgentUp ? "lose-answer" : "lose-request"),
    cutOff: () => proxy.cut(),
    show: (pane, screen) => draw(pane, screen),
    showDialog: (pane) => draw(pane, DIALOG.trimEnd()),
    typed: () => typedIn(own.folder),
    read: () => "",
    pidsOf: (pane) => {
      const pid = Number(pane.split(":", 3)[2]);
      return { shell: pid, claude: pid };
    },
    keepsHistory: false,
  };
}

/** A board on the core, its terminals with `waits` shortened, and a start that returns once the program in Claude's place is up. */
async function onCore(waits?: CoreHost["waits"]) {
  const proxy = await proxyOf(present(real, "the real core").core.socket);
  const own = board(proxy.socket);
  const terminals = coreTerminals({ ...own.host, ...(waits !== undefined && { waits }) });
  made.push(() => {
    proxy.cut();
    own.remove();
  });
  const start: Terminals["start"] = async (order: StartOrder) => {
    own.standIn(order.name);
    const opened = await terminals.start({ ...order, folder: own.worktree });
    await waitFor("the program's first turn", async () => isUp(await terminals.list()));
    return opened;
  };
  return { proxy, own, bare: terminals, terminals: { ...terminals, start } };
}

const inputOf = (folder: string): string => readFileSync(path.join(folder, "input"), "utf8");

/** What was typed into the program of `folder`, once no more of it arrives: pasted texts are prompts, and what is left are keys. */
async function typedIn(folder: string): Promise<Typed> {
  const typed = await settledInput(folder);
  const prompts = typed.matchAll(PASTE).map(([, text]) => text as string).toArray();
  const keys = (typed.replaceAll(PASTE, "").match(KEY) ?? []).map((key) => KEY_NAMES[key] ?? key);
  return { prompts, keys };
}

const isUp = (listed: Awaited<ReturnType<Terminals["list"]>>): boolean => listed?.some(({ status }) => status === "idle") === true;

async function settledInput(folder: string): Promise<string> {
  const seen = inputOf(folder);
  await sleep(SETTLE_MS);
  return seen === inputOf(folder) ? seen : settledInput(folder);
}

const order = (name: string, over: Partial<StartOrder> = {}): StartOrder =>
  ({ name, folder: "/", env: {}, agentArguments: [], what: name, beforeAgent: async () => {}, ...over });

if (isOn) contractCases({ implementation: "hc", subject: coreSubject });

onRealHc("HEY-698: hc: the program gets the order's environment and arguments, and nothing of the core's", async () => {
  const { own, terminals } = await onCore();
  const agentArguments = ["two words", `a "double" and a 'single' quote`, "first line\nsecond; $(line)"];
  const value = "it's $HOME\nand `more` value-of-the-order";
  await terminals.start(order("t-env", { env: { ORDERED: value }, agentArguments }));
  const report = reportOf(own.folder);
  assert.deepEqual([report.argv, report.cwd, report.columns, report.rows], [agentArguments, own.worktree, 200, 50]);
  assert.deepEqual([report.env.ORDERED, report.env.TERM, report.env.LANG, report.env.OTHER_REPOSITORY_TOKEN], [value, "xterm-256color", "C.UTF-8", undefined]);
  assert.deepEqual(readdirSync(own.host.runFolder("t-env")), [], "no gate file is left");
  assert.deepEqual(filesHolding(present(real, "the real core").core.root, "value-of-the-order"), [], "no value is in hc's folders");
});

onRealHc("HEY-698: hc: a read types nothing at a full-screen program", async () => {
  const { own, terminals } = await onCore();
  const { pane } = await terminals.start(order("t-full"));
  writeFileSync(path.join(own.folder, "screen"), `${FULL_SCREEN}full screen`);
  await waitFor("the full screen", async () => shows(terminals, pane, "full screen"));
  await terminals.read(pane, { part: "history", lines: 100 });
  await terminals.read(pane, { part: "screenTail", lines: 5 });
  await sleep(SETTLE_MS);
  assert.equal(inputOf(own.folder), "");
});

onRealHc("HEY-698: hc: a start that fails before the gate opens launches nothing and leaves no terminal", async () => {
  const { own, terminals } = await onCore();
  const failed = terminals.start(order("t-gate", { beforeAgent: async () => { throw new Error("no scope"); } }));
  await assert.rejects(failed, /could not start Claude for t-gate \(no scope\)/);
  const listed = await terminals.list();
  assert.deepEqual(listed, []);
  await sleep(SETTLE_MS);
  assert.equal(existsSync(path.join(own.folder, "report.json")), false);
});

onRealHc("HEY-698: hc: a program that cannot be found fails the start, and leaves no terminal and no gate", async () => {
  const { own, bare } = await onCore({ gateMs: 2000 });
  await assert.rejects(bare.start(order("t-none", { folder: own.worktree })), /did not take its environment/);
  const listed = await bare.list();
  assert.deepEqual(listed, []);
  assert.deepEqual(readdirSync(own.host.runFolder("t-none")), []);
});

onRealHc("HEY-698: hc: a lost answer to a start is really lost, and the start goes on with its terminal", async () => {
  const { proxy, terminals } = await onCore();
  proxy.onNextRun("lose-answer");
  await terminals.start(order("t-lost"));
  assert.equal(proxy.lost(), 1);
  const listed = await terminals.list();
  assert.equal(listed?.length, 1);
});

onRealHc("HEY-698: hc: a board hears and closes only its own terminals", async () => {
  const one = await onCore();
  const other = await onCore();
  const { workspace } = await one.terminals.start(order("t-own"));
  const heard = await other.terminals.list();
  assert.deepEqual(heard, []);
  await assert.rejects(other.terminals.close(workspace), /no run/);
  const still = await one.terminals.list();
  assert.equal(still?.length, 1);
});

/** Register the test `title`, which asks `holds`, and skip it where the host tests are switched off. */
function onRealHc(title: string, holds: Holds): void {
  void test(title, { skip: !isOn }, holds);
}

/** The files of the core's state, runtime, config and home folders in `root` that hold `text`. */
function filesHolding(root: string, text: string): string[] {
  const files = ["s", "r", "f", "h"].flatMap((folder) => readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true }));
  return files.filter((file) => file.isFile() && readFileSync(path.join(file.parentPath, file.name)).includes(text)).map((file) => file.name);
}

const reportOf = (folder: string): Report => JSON.parse(readFileSync(path.join(folder, "report.json"), "utf8")) as Report;

function lastLineOf(text: string): string {
  return text.slice(text.lastIndexOf("\n") + 1).trim();
}

async function shows(terminals: Terminals, pane: string, text: string): Promise<boolean> {
  const screen = await terminals.read(pane, { part: "screen" });
  return screen.includes(text);
}
