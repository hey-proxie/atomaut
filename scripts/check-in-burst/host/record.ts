#!/usr/bin/env node
/**
 * The recorder on the board's host (HEY-660), asked on stdin by `burst.ts`. With `--no-inspector` it opens nothing; otherwise it closes the board's inspector when stdin ends, on a signal and after `LIMIT_MS` without a word, so a run that fails leaves none open.
 */
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

import type { Recording } from "./record.types.ts";
import { answerTo, close, keepRecords, recordingOf } from "./record-program.ts";

/** How long the recorder waits for its next word before it gives the run up. */
const LIMIT_MS = 15 * 60_000;

const { values } = parseArgs({ options: { out: { type: "string" }, unit: { type: "string", default: "atomaut-instance.service" }, pid: { type: "string" }, "inspect-port": { type: "string", default: "9229" }, "no-inspector": { type: "boolean", default: false } } });
const recording = recordingOf({ out: values.out as string, unit: values.unit, pid: values.pid, port: Number(values["inspect-port"]), isInspected: !values["no-inspector"] });
const lines = createInterface({ input: process.stdin });

process.stdout.on("error", () => undefined);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => lines.close());
const idle = setTimeout(() => lines.close(), LIMIT_MS).unref();
lines.on("line", () => idle.refresh());

await served(recording);
await close(recording);
keepRecords(recording);
process.stdin.destroy();

/** Answers each line with what `recorder` does, until there is no more to read. A caller that has gone is nothing to answer. */
async function served(recorder: Recording): Promise<void> {
  for await (const line of lines) process.stdout.write(`${JSON.stringify(await answerTo(recorder, line))}\n`);
}
