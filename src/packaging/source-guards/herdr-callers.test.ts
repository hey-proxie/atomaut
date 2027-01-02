/**
 * HEY-697: THE BOARD ASKS A RUN'S TERMINAL THROUGH `terminals/`. A file of ticket mode that calls herdr itself, or works out herdr's pane id, is a run another implementation cannot serve.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { Source } from "./herdr-callers.types.ts";

const ROOT = fileURLToPath(new URL("../../ticket-mode/", import.meta.url));

const SOURCE = /\.ts$/;
const NOT_SOURCE = /\.test\.ts$|\.test\.support\.ts$|^terminals\//;
const COMMENTS = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm;
const ASKS_HERDR = /\bherdr(?:Call|Async|Probe)\s*(?:\?\.)?\(|\brootPaneOf\b/;

/** The files that stay on herdr's command line, each with why. An entry that no longer does fails below, so the list cannot outlive its reasons. */
const ALLOWED: Record<string, string> = {
  "liaison/seat.ts": "the liaison seat is no run's terminal",
  "liaison/seat/agent-start.ts": "starts the liaison seat",
  "liaison/seat/compaction.ts": "compacts the liaison seat, by its pane",
  "reviewer-after-restart/restart-reviewers.ts": "reviewers stay on herdr: their seats are part of a published plugin contract",
  "run-environment/pane-process.ts": "herdr's implementation asks it for the two pids, and its own tests call it with a herdr call",
};

const isAsking = ({ text }: Source): boolean => ASKS_HERDR.test(text.replaceAll(COMMENTS, ""));

/** The files of `sources` that ask herdr and are not in `allowed`, and those of `allowed` that no longer do. PURE. */
const judged = (sources: readonly Source[], allowed: Readonly<Record<string, string>>) => {
  const asking = new Set(sources.filter((source) => isAsking(source)).map(({ path }) => path));
  return { offenders: [...asking].filter((path) => !Object.hasOwn(allowed, path)), stale: Object.keys(allowed).filter((path) => !asking.has(path)) };
};

const sources = (): Source[] => readdirSync(ROOT, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && SOURCE.test(entry.name))
  .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)))
  .filter((path) => !NOT_SOURCE.test(path))
  .map((path) => ({ path, text: readFileSync(join(ROOT, path), "utf8") }));

test("HEY-697: POSITIVE CONTROL -- a made-up offender is caught, a comment is not, and a listed file that stopped asking is stale", () => {
  const offenders = ["await context.herdrCall([], 1);", "await herdrAsync([]);", "host.herdrProbe?.([]);", "const pane = rootPaneOf(workspace);"];
  for (const text of offenders) assert.deepEqual(judged([{ path: "pool/new.ts", text }], {}).offenders, ["pool/new.ts"], text);
  const clean = "/** `herdrCall(...)` */\n// rootPaneOf\nconst { herdrCall } = context;";
  assert.deepEqual(judged([{ path: "pool/new.ts", text: clean }], { "pool/new.ts": "was" }), { offenders: [], stale: ["pool/new.ts"] });
});

test("HEY-697: only `terminals/` and the listed files of ticket mode ask herdr or work out its pane id", () => {
  assert.deepEqual(judged(sources(), ALLOWED), { offenders: [], stale: [] });
});
