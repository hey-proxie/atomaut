/** What is done to one run's terminal on hc (HEY-698). Every operation first asks whether the terminal is still the run's. */
import { setTimeout as sleep } from "node:timers/promises";

import { readSafetyPrompt } from "../../../pane-screen/safety-prompt.ts";
import type { ScreenPart, Terminals } from "../../index.types.ts";
import { TerminalUnansweredError } from "../../unanswered.ts";
import { HcRefusedError } from "../client/errors.ts";
import { killTerminal, readTerminal, removeTerminal } from "./asks.ts";
import { hasRunLabels, LABEL, liveRun, parseRunId, terminalAt } from "./ids.ts";
import type { Core, RunId, Sent } from "./index.types.ts";
import { inHerdrWords, isWord, refused } from "./refusals.ts";
import { readTurn } from "./turns.ts";

export const runOperations = (core: Core): Pick<Terminals, "read" | "prompt" | "press" | "shellPid" | "claudePid" | "close"> => ({
  read: (pane, what) => readRun(core, pane, what),
  prompt: (pane, text) => promptRun(core, pane, text),
  press: (pane, keys) => pressRun(core, pane, keys),
  shellPid: (pane) => pidOfRun(core, pane),
  claudePid: (pane) => pidOfRun(core, pane),
  close: (workspace) => closeRun(core, workspace),
});

/** Reading the screen only, of `pane` on `core`, and `what` of it: a history read may send input to a full-screen program, and Claude Code is one. */
async function readRun(core: Core, pane: string, what: ScreenPart): Promise<string> {
  const { address } = await liveRun(core, pane, "pane_not_found");
  const screen = await worded(readTerminal(core.client, address), "pane_not_found");
  return what.part === "screen" ? screen : screen.split("\n").slice(-what.lines).join("\n");
}

/** hc knows no dialog of a program that reports no status, so the screen of `pane` is read before `text` is sent on `core`. One send, never forced. */
async function promptRun(core: Core, pane: string, text: string): Promise<void> {
  const { address, labels } = await liveRun(core, pane, "pane_not_found");
  const screen = await worded(readTerminal(core.client, address), "pane_not_found");
  if (readSafetyPrompt(screen) !== null) throw refused(`a dialog is open in ${pane}: nothing was typed`, "agent_blocked");
  await sendOnce(core, { address, text, name: labels[LABEL.run] as string, at: core.now() });
}

async function sendOnce(core: Core, sent: Sent): Promise<void> {
  try {
    await core.client.call("terminal.send", { terminal: sent.address, text: sent.text });
  } catch (error) {
    await passUnlessTaken(core, sent, error);
  }
}

/** A send whose answer was lost, `error`, counts when the turn of `sent` on `core` shows that it arrived. */
async function passUnlessTaken(core: Core, sent: Sent, error: unknown): Promise<void> {
  if (error instanceof TerminalUnansweredError && (await wasTaken(core, sent))) return;
  throw inHerdrWords(error, "pane_not_found");
}

/** Whether the turn file shows a prompt taken since `sent` was, looked for until the wait of `core` is over. */
async function wasTaken(core: Core, sent: Sent): Promise<boolean> {
  const deadline = core.now() + core.waits.takenMs;
  while (!isTaken(core, sent)) {
    if (core.now() >= deadline) return false;
    await sleep(core.waits.lookMs);
  }
  return true;
}

function isTaken(core: Core, { name, at }: Sent): boolean {
  const promptedAt = readTurn(core.host.stateFolder, name)?.promptedAt;
  return typeof promptedAt === "number" && promptedAt >= at;
}

/** Send `keys` to `pane` on `core`. They are never sent again. */
async function pressRun(core: Core, pane: string, keys: readonly string[]): Promise<void> {
  const { address } = await liveRun(core, pane, "pane_not_found");
  await worded(core.client.call("terminal.keys", { terminal: address, keys }), "pane_not_found");
}

/** The run's program is the process hc started, since the gate script becomes it: both pids of the board's are that one, and null when `pane` is gone from `core`. */
async function pidOfRun(core: Core, pane: string): Promise<number | null> {
  try {
    const { pid } = await liveRun(core, pane, "pane_not_found");
    return pid;
  } catch (error) {
    if (isWord(error, "pane_not_found")) return null;
    throw error;
  }
}

/** End the terminal of `workspace` and have the hc of `core` forget it. The record of a run that had ended by itself is forgotten too, and then the run was not there. */
async function closeRun(core: Core, workspace: string): Promise<void> {
  const asked = parseRunId(workspace);
  const terminal = asked === null ? null : await recordOf(core, asked);
  if (asked === null || terminal === null) throw refused(`there is no run ${workspace} on hc`, "workspace_not_found");
  const isLive = terminal.state === "live";
  if (isLive) await worded(killTerminal(core.client, asked.address), "workspace_not_found");
  await forget(core, asked.address);
  if (!isLive) throw refused(`the run ${workspace} had ended`, "workspace_not_found");
}

/** The record of the run `asked` on `core`, live or finished, or null when hc has none of this board's with that process. */
async function recordOf(core: Core, asked: RunId) {
  const terminal = await terminalAt(core, asked.address);
  return terminal !== null && terminal.pid === asked.pid && hasRunLabels(core.board, terminal) ? terminal : null;
}

/** Remove `address` from the hc of `core`. Gone already is forgotten already: a removal asked again after a lost answer finds nothing. */
async function forget(core: Core, address: string): Promise<void> {
  try {
    await removeTerminal(core.client, address);
  } catch (error) {
    if (!(error instanceof HcRefusedError) || error.kind !== "not_found") throw inHerdrWords(error, "workspace_not_found");
  }
}

const worded = async <Answer>(asked: Promise<Answer>, gone: string): Promise<Answer> => {
  try {
    return await asked;
  } catch (error) {
    throw inHerdrWords(error, gone);
  }
};
