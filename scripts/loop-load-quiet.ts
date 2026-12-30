/**
 * Nothing loads this file but the environment `startThrowawayInstance` builds for a `quiet` board (HEY-38): a test about something else must neither start a program for the board's background checks nor wait for the machine it runs on.
 * In the instance, the check of the serves and the checks of the plugins are answered here without their child of Node, and the host's pressure files read as calm: the board starts no queued run while its host is under pressure.
 * Each thing stood in for is noted in the log. That environment also ticks further apart, and has no tracker refresh or feedback sweep come round while a test runs.
 */
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { appendFileSync } from "node:fs";
import files from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { Readable } from "node:stream";

import type { ExecFileArguments, ExecFileCall, ReadFileCall, ReplaceableChildProcess, ReplaceableFiles, SpawnCall, StoodInChild } from "./loop-load-quiet.types.ts";

const { LOOP_LOAD_QUIET_LOG: log } = process.env;
const NO_SERVE_CHECKS = `\n${JSON.stringify({ checks: [], isCut: false })}\n`;
const NO_PLUGIN_CHECKS = JSON.stringify({ error: "this board makes no plugin checks" });
const CALM = "some avg10=0.00 avg60=0.00 avg300=0.00 total=0\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";

/** Whether one of `commandArguments` names `program`. */
const isNamed = (commandArguments: unknown, program: string): boolean => Array.isArray(commandArguments) && commandArguments.some((argument) => String(argument).includes(program));

/** Puts the stand-ins, noting in the file at `into`, where every later import finds them. */
function install(into: string): void {
  const processes = childProcess as unknown as ReplaceableChildProcess;
  processes.execFile = servesStoodIn(processes.execFile, into);
  processes.spawn = pluginChecksStoodIn(processes.spawn, into);
  const reads = files as unknown as ReplaceableFiles;
  reads.readFile = calmHost(reads.readFile, into);
  syncBuiltinESMExports();
}

/** `execFile`, but for the serve check's child, which is answered without being started and noted in the file at `into`. */
function servesStoodIn(execFile: ExecFileCall, into: string): ExecFileCall {
  const standIn: ExecFileCall = (...call) => (isNamed(call[1], "serve-check-child.ts") ? noServeChecks(call[3], into) : execFile(...call));
  return Object.defineProperties(standIn, Object.getOwnPropertyDescriptors(execFile));
}

/** Notes the check in the file at `into`, and tells `done` of no checks: the child `execFile` would have given has no stdin to write to. */
function noServeChecks(done: ExecFileArguments[3], into: string): unknown {
  appendFileSync(into, "serve check\n");
  setImmediate(done, null, NO_SERVE_CHECKS, "");
  return { stdin: null };
}

/** `spawn`, but for the plugins' check child, which is answered without being started and noted in the file at `into`. */
function pluginChecksStoodIn(spawn: SpawnCall, into: string): SpawnCall {
  return (...call) => (isNamed(call[1], "/plugins/health-report/check-child.ts") ? noPluginChecks(into) : spawn(...call));
}

/** A child that was never started, noted in the file at `into`: it prints the error of a board that makes no plugin checks, and closes once that has been read. */
function noPluginChecks(into: string): StoodInChild & EventEmitter {
  appendFileSync(into, "plugin checks\n");
  const child = Object.assign(new EventEmitter(), { stdout: Readable.from([NO_PLUGIN_CHECKS]), stderr: Readable.from([]) });
  child.stdout.once("end", () => setImmediate(() => child.emit("close", 0)));
  return child;
}

/** `readFile`, but for the host's pressure files, which say nothing stalls and are noted in the file at `into`. */
function calmHost(readFile: ReadFileCall, into: string): ReadFileCall {
  return (path, options) => (String(path).startsWith("/proc/pressure/") ? calm(into) : readFile(path, options));
}

async function calm(into: string): Promise<string> {
  appendFileSync(into, "host pressure\n");
  return CALM;
}

if (log !== undefined) install(log);
