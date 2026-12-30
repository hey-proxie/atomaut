/** The swimlanes a row report writes. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { type TraceEvent } from "../store.ts";
import { at, linesPrintedBy } from "../trace-fixture.ts";
import { writeSwimlanes } from "./row-report.ts";

test("--html writes the swimlane to the path, one file per row when a number names several, and prints where (#3512)", () => {
  const directory = temporaryDirectory("trace-swimlane-");
  const subject = (title: string) => ({ title, found: [{ id: "gh:a:filed", kind: "filed", source: "github", session: "github", at: at("2026-10-04T10:00:00Z"), row: 9001, pr: null, repo: null, cause: null, causeKey: null, wakeId: null, actor: "product-manager" } as TraceEvent] });
  const now = at("2026-10-04T12:00:00Z");
  const lines = linesPrintedBy("log", () => {
    writeSwimlanes({ out: join(directory, "one.html"), subjects: [subject("row #9001")], now, github: { calls: 2, read: 1, added: 1 } });
    writeSwimlanes({ out: join(directory, "many.html"), subjects: [subject("row #9001"), subject("row #9002")], now, github: { calls: 2, read: 1, added: 1 } });
  });
  assert.match(readFileSync(join(directory, "one.html"), "utf8"), /^<!doctype html>[\s\S]*<title>Swimlane row #9001<\/title>/);
  assert.match(readFileSync(join(directory, "many-row-9001.html"), "utf8"), /<h1>Swimlane: row #9001<\/h1>/);
  assert.match(readFileSync(join(directory, "many-row-9002.html"), "utf8"), /<h1>Swimlane: row #9002<\/h1>/);
  assert.equal(lines.length, 3);
  const oneHtml = join(directory, "one.html");
  assert.match(String(lines[0]), new RegExp(`^wrote ${RegExp.escape(oneHtml)}: the swimlane of row #9001, 1 events; GitHub: 2 REST calls`));
});
