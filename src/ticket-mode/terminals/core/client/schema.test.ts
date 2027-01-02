/** HEY-698: every method called, field sent and field read is in the excerpt of hc's released schema, kept with the sha256 of the whole file. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { HC_METHODS, HC_VERSION } from "./protocol.ts";
import type { Excerpt } from "./schema.test.types.ts";

const excerpt = JSON.parse(readFileSync(new URL("schema-excerpt.json", import.meta.url), "utf8")) as Excerpt;

const SENT: Readonly<Record<(typeof HC_METHODS)[number], readonly string[]>> = {
  hello: ["generation"],
  "terminal.run": ["argv", "cwd", "labels", "size", "no_parent"],
  "terminal.list": ["labels"],
  "terminal.get": ["terminal"],
  "terminal.read": ["terminal", "lines"],
  "terminal.send": ["terminal", "text"],
  "terminal.keys": ["terminal", "keys"],
  "terminal.kill": ["terminal"],
  "terminal.rm": ["terminal"],
};

const TERMINAL = ["address", "state", "pid", "keep", "labels"];
const READ: Readonly<Record<string, readonly string[]>> = { HelloResult: ["generation", "version", "methods"], Terminal: TERMINAL, RunResult: TERMINAL, ListResult: ["terminals"], ReadResult: ["text"] };

test("HEY-698: the excerpt is of the pinned version's released schema", () => {
  assert.match(excerpt.source, new RegExp(String.raw`/v${HC_VERSION}/schema/released\.openrpc\.json$`));
  assert.match(excerpt.sha256, /^[0-9a-f]{64}$/);
});

/** The fields sent to `method` that the released one does not take. */
function untakenBy(method: (typeof HC_METHODS)[number]): string[] {
  const taken = excerpt.methods[method]?.params ?? [];
  return SENT[method].filter((field) => !taken.includes(field)).map((field) => `${method} ${field}`);
}

test("HEY-698: every method the board calls takes every field it is sent", () => {
  assert.deepEqual(Object.keys(excerpt.methods), [...HC_METHODS]);
  const untaken = HC_METHODS.flatMap((method) => untakenBy(method));
  assert.deepEqual(untaken, []);
});

/** The fields read of `result` that the released one lacks. */
function missingOf(result: string): string[] {
  const released = excerpt.results[result] ?? [];
  return (READ[result] ?? []).filter((field) => !released.includes(field)).map((field) => `${result}.${field}`);
}

test("HEY-698: every field the board reads is in the released answer", () => {
  const results = Object.keys(READ);
  const unknown = results.flatMap((result) => missingOf(result));
  assert.deepEqual(unknown, []);
});
