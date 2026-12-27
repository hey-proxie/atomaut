/**
 * Nothing loads this file but the throwaway environment `startThrowawayInstance` builds when asked to make no serve check: the board's check of its serves runs in a child of Node, and a test about something else starts no program for it
 * (HEY-38). In the instance, the call that would start the child is answered here with no checks, and noted in the log.
 */
import childProcess from "node:child_process";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import type { ExecFileArguments, ExecFileCall, ReplaceableChildProcess } from "./loop-load-serve-check.types.ts";

const { LOOP_LOAD_SERVE_CHECK_LOG: log } = process.env;
const NO_CHECKS = `\n${JSON.stringify({ checks: [], isCut: false })}\n`;

/** Whether `commandArguments` are those of the serve check's child. */
const isServeCheckChild = (commandArguments: unknown): boolean => Array.isArray(commandArguments) && commandArguments.some((argument) => String(argument).includes("serve-check-child.ts"));

/** Puts the stand-in, noting in the file at `into`, where every later import of `execFile` finds it. */
function install(into: string): void {
  const target = childProcess as unknown as ReplaceableChildProcess;
  target.execFile = standingIn(target.execFile, into);
  syncBuiltinESMExports();
}

/** `execFile`, but for the serve check's child, which is answered without being started and noted in the file at `into`. */
function standingIn(execFile: ExecFileCall, into: string): ExecFileCall {
  const standIn: ExecFileCall = (...call) => (isServeCheckChild(call[1]) ? answered(call[3], into) : execFile(...call));
  return Object.defineProperties(standIn, Object.getOwnPropertyDescriptors(execFile));
}

/** Notes the check in the file at `into`, and tells `done` of no checks: the child `execFile` would have given has no stdin to write to. */
function answered(done: ExecFileArguments[3], into: string): unknown {
  appendFileSync(into, "stood in\n");
  setImmediate(done, null, NO_CHECKS, "");
  return { stdin: null };
}

if (log !== undefined) install(log);
