#!/usr/bin/env node
/**
 * The recorder on the board's host (HEY-660), asked on stdin by `burst.ts`. It closes the board's inspector when stdin ends, on a signal and after `LIMIT_MS`, so a run that fails leaves none open.
 */
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

import type { Recording } from "./record.types.ts";
import { answerTo, close, recordingOf } from "./record-program.ts";

const LIMIT_MS = 20 * 60_000;

const { values } = parseArgs({ options: { out: { type: "string" }, unit: { type: "string", default: "atomaut-instance.service" }, pid: { type: "string" }, "inspect-port": { type: "string", default: "9229" } } });
const recording = recordingOf({ out: values.out as string, unit: values.unit, pid: values.pid, port: Number(values["inspect-port"]) });
const lines = createInterface({ input: process.stdin });

process.stdout.on("error", () => undefined);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => lines.close());
setTimeout(() => lines.close(), LIMIT_MS).unref();

await served(recording);
await close(recording);
process.stdin.destroy();

/** Answers each line with what `recorder` does, until there is no more to read. A caller that has gone is nothing to answer. */
async function served(recorder: Recording): Promise<void> {
  for await (const line of lines) process.stdout.write(`${JSON.stringify(await answerTo(recorder, line))}\n`);
}
