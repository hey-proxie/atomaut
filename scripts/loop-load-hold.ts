/**
 * Nothing loads this file but the throwaway environment `startThrowawayInstance` builds when asked to hold the board thread: it is a stand-in for a synchronous spawn, not part of the instance.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isMainThread } from "node:worker_threads";

/** How long the held call may last, in seconds: the cut the test's reads must fit inside. */
const HOLD_LIMIT_S = 5;
const POLL_MS = 50;
const { LOOP_LOAD_HOLD_START: start, LOOP_LOAD_HOLD_GATE: gate, LOOP_LOAD_HOLD_LOG: log } = process.env;

/**
 * Whether this is the instance's board thread: the main thread of `ticket-mode/server.ts` (`bin.ts` starts it as a child). The programs the instance starts inherit this preload through NODE_OPTIONS, and would each hold themselves too. The board thread makes no synchronous call now, so the hold stands in for any synchronous spawn it could make.
 */
const isBoardThread = (): boolean => isMainThread && (process.argv[1] ?? "").endsWith("ticket-mode/server-cli.ts");

/** Whether the test asked for the hold: it named all three files. */
const isHoldAsked = start !== undefined && gate !== undefined && log !== undefined;

if (isHoldAsked && isBoardThread()) {
  const timer = setInterval(() => {
    if (!existsSync(start)) return;
    clearInterval(timer);
    const polls = Math.round((HOLD_LIMIT_S * 1000) / POLL_MS);
    execFileSync("sh", ["-c", `echo held >> "$1"\ni=0\nwhile [ ! -e "$2" ] && [ "$i" -lt ${polls} ]; do sleep 0.05; i=$((i + 1)); done\necho released >> "$1"`, "sh", log, gate], { stdio: "ignore" });
  }, POLL_MS);
  timer.unref();
}
