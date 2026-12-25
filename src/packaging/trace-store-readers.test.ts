/**
 * Fixtures only: scratch stores and scratch source trees, and nothing here reads `~/.cache/atomaut`, GitHub or a transcript.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- no test here calls `gh`; the CLI cases run `trace.ts duplicates` and `trace.ts cost` against a scratch store
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { costBy, costOf, duplicateIds, PRICES, repriceEvents } from "../trace/store.ts";
import type { TraceEvent } from "../trace/store.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MILLION = 1_000_000;

const turn = (id: string, extra: Record<string, unknown> = {}) => ({
  id, kind: "turn", source: "transcript", at: Date.UTC(2026, 9, 10, 12), session: "worker-9001", row: 9001, pr: null, repo: null, cause: "ready-row-unclaimed", causeKey: null, wakeId: null, ...extra,
}) as unknown as TraceEvent;
const scratch = (prefix: string) => {
  const dir = tmpDir(prefix);
  return { dir, store: join(dir, "events.ndjson") };
};

test("the count does not depend on how the line is written: another key first, an escaped id, a line spanning two chunks, an unfinished last line and a missing file", () => {
  const { dir, store } = scratch("trace-readers-shapes-");
  const lines = [
    JSON.stringify({ kind: "turn", id: "reordered" }), JSON.stringify({ kind: "turn", id: "reordered" }),
    JSON.stringify({ id: 'quote"d', kind: "turn" }), JSON.stringify({ id: 'quote"d', kind: "wake" }),
    JSON.stringify({ id: "long", pad: "x".repeat(300) }), JSON.stringify({ id: "long", pad: "y".repeat(300) }),
    JSON.stringify({ id: "single" }),
  ];
  writeFileSync(store, `${lines.join("\n")}\n{"id":"single","half`);
  const found = duplicateIds(store, 64);
  assert.deepEqual([...found.ids].sort(), [["long", 2], ["quote\"d", 2], ["reordered", 2]]);
  assert.equal(found.lines, 7, "the line a writer is still writing is not counted");
  assert.equal(duplicateIds(join(dir, "none.ndjson")).ids.size, 0, "a missing store holds none");
});

const SONNET = "claude-sonnet-5-5";
const TOKENS = { input: 1000, output: 100, cacheRead: 3 * MILLION, cacheWrite5m: 0, cacheWrite1h: 20_000 };
const sonnet = PRICES.find((price) => price.prefix === SONNET) as (typeof PRICES)[number];
/** The price of `TOKENS` worked from the `PRICES` row by hand, so the expectation is not `costOf` agreeing with itself. */
const BY_HAND = (TOKENS.input * sonnet.input + TOKENS.output * sonnet.output + TOKENS.cacheRead * sonnet.cacheRead + TOKENS.cacheWrite1h * sonnet.input * 2) / MILLION;
const STORED_WRONG = 99;

test("costBy reads a turn once priced from its tokens and the repricing of the store agrees with it", () => {
  const events = [turn("t1", { model: SONNET, tokens: TOKENS, costUsd: STORED_WRONG })];
  assert.equal(costBy(events, "day").total.usd, costOf(SONNET, TOKENS));
  assert.equal(repriceEvents(events)[0].costUsd, costOf(SONNET, TOKENS));
  assert.equal(costBy(events, "day").total.usd, Math.round(BY_HAND * 1e8) / 1e8);
});

/** Where a module may read the store's lines itself, and why. A reader not named here goes through `readStore`, `openStore` or `duplicateIds`, which keep the last copy of each id. */
const ALLOWED: Record<string, string> = {
  "src/crash-recover.ts": "`lastTurnProfiles` runs at boot after a hard crash, where the last line of the file may be torn: it skips a line that does not parse, which `readStore` refuses to do, and keeps the last model and effort per transcript, so an id twice changes nothing",
  "src/trace/otel-receiver.ts": "`loadSeenIds`, the receiver's id scan: it reads the ids of the `source: otel` lines it already appended so it does not append one twice; it sums nothing",
  "src/trace/freshness.ts": "`newestTurnAt`: the tail of the file, for the newest turn's `at`; a maximum, so an id twice and a stored `costUsd` change nothing, and the whole file is 500 MB every five minutes",
};

/** The module that IS the reads (`readStore`, `openStore`, `duplicateIds`, the rewrite): left out of the walk here, in code, so it is not an entry in the list a reader of this file would argue with. */
const OWNER = "src/trace/store.ts";

/** The calls that read a file's bytes or lines, or hand them to a tool that does. `loadSeenIds` is the receiver's line scan under another name, so a caller of it is a raw reader too. */
const RAW_READ = /\b(readFileSync|readFile|createReadStream|openSync|readSync|createInterface|loadSeenIds|execFileSync|execSync|spawnSync|execFile|spawn)\s*\(/g;
/** What names the store file in the text of a call: the default path, the `--store` flag and the names every module gives the path. */
const STORE_TOKEN = /\bdefaultStore\s*\(|events\.ndjson|["']--store["']/;
const STORE_NAMES = ["storePath", "storeFile", "STORE_PATH", "store"];
/** A tool that reads a file's lines for a person's script. A `spawnSync(node, [trace.ts, "--store", path])` hands the path to a reader that goes through `readStore`, and is not one. */
const LINE_TOOLS = /^["'](cat|jq|grep|awk|sed|head|tail|wc|sort|python3?|bash|sh|zsh|perl|rg|ugrep)["']/;
const SPAWNERS = new Set(["execFileSync", "execSync", "spawnSync", "execFile", "spawn"]);

/**
 * The `file:line` of each raw read of a store path in the module sources under `root` (tests and fixtures are not modules that report).
 * A sum over the raw lines is wrong twice over: an id on more than one line counts twice, and a stored `costUsd` is the price of the day it was ingested.
 * @param root the directory the module sources are under
 * @param files the module paths to scan, relative to `root`
 */
function rawStoreReads(root: string, files: string[] = sources(root)): { file: string; line: number; text: string; }[] {
  const found: { file: string; line: number; text: string; }[] = [];
  for (const file of files) {
    const source = readFileSync(join(root, file), "utf8");
    found.push(...rawReadsIn(source, file));
  }
  return found;
}

function rawReadsIn(source: string, file: string): { file: string; line: number; text: string; }[] {
  const names = new RegExp(`\\b(?:${storeNames(source).join("|")})\\b`);
  const found: { file: string; line: number; text: string; }[] = [];
  [...source.matchAll(RAW_READ)].forEach((call) => {
    const args = callText(source, (call.index ?? 0) + call[0].length - 1);
    const aimed = SPAWNERS.has(call[1]) ? LINE_TOOLS.test(firstArgument(args).trim()) && (STORE_TOKEN.test(args) || names.test(args)) : STORE_TOKEN.test(firstArgument(args)) || names.test(firstArgument(args));
    if (aimed) found.push({ file, line: source.slice(0, call.index).split("\n").length, text: `${call[1]}(${args.slice(0, 80)}` });
  });
  return found;
}

/**
 * The names a module gives the store path: the usual ones, and what is assigned on a line that names the default path or the flag.
 * A name assigned from one of those by an alias or an index is the path too (`const file = argv[flag + 1]`), but a call is not: `stateFileFor(storePath)` is the ingest state's file, beside the store.
 * @param source the text of the module
 */
function storeNames(source: string): string[] {
  const names = new Set(STORE_NAMES);
  for (const line of source.split("\n")) {
    if (!STORE_TOKEN.test(line)) continue;
    for (const found of line.matchAll(/(?:const|let|var)\s+(\w+)\s*=|\bstore:\s*(\w+)/g)) names.add(found[1] ?? found[2]);
  }
  for (let grew = true; grew;) {
    grew = false;
    [...source.matchAll(/(?:const|let|var)\s+(\w+)\s*=([^\n]*)/g)].forEach((found) => {
      if (!names.has(found[1]) && !found[2].includes("(") && [...names].some((name) => new RegExp(`\\b${name}\\b`).test(found[2]))) {
        names.add(found[1]);
        grew = true;
      }
    });
  }
  return [...names];
}

/**
 * The first argument of a call's text: up to the first comma outside brackets and strings.
 * @param args the text between the call's parentheses
 */
function firstArgument(args: string): string {
  let depth = 0;
  for (let index = 0; index < args.length; index += 1) {
    const char = args[index];
    if (char === '"' || char === "'" || char === "`") {
      index = pastString(args, index, char);
    } else if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    else if (char === "," && depth === 0) return args.slice(0, index);
  }
  return args;
}

/**
 * The text of the call whose `(` is at `open`, to its closing `)`, skipping string literals.
 * @param source the text of the module
 * @param open the index of the call's opening parenthesis
 */
function callText(source: string, open: number): string {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === '"' || char === "'" || char === "`") {
      index = pastString(source, index, char);
    } else if (char === "(") depth += 1;
    else if (char === ")" && (depth -= 1) === 0) return source.slice(open + 1, index);
  }
  return source.slice(open + 1);
}

/** Where `text` stands after the string literal that opens at or before `index` and is opened by `char`: at its closing quote, or at the end. */
function pastString(text: string, index: number, char: string): number {
  let at = index + 1;
  for (; at < text.length && text[at] !== char; at += 1) if (text[at] === "\\") at += 1;
  return at;
}

/**
 * The modules under `root`: `.ts` and `.mjs`, not tests, not fixtures. Paths are relative to `root`.
 * @param root the directory the walk starts from
 * @param dir the directory under `root` to walk, relative to it
 */
function sources(root: string, dir = "src"): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "fixtures" || entry.name === "node_modules" ? [] : sources(root, path);
    return /\.(ts|mjs)$/.test(entry.name) && !/\.test\.(ts|mjs)$/.test(entry.name) && path !== OWNER ? [path] : [];
  });
}

/**
 * A scratch tree with each module written under `src/`.
 * @param modules the module text, keyed by its path under `src/`
 */
function tree(modules: Record<string, string>) {
  const { dir } = scratch("trace-readers-tree-");
  for (const [name, text] of Object.entries(modules)) {
    mkdirSync(dirname(join(dir, "src", name)), { recursive: true });
    writeFileSync(join(dir, "src", name), text);
  }
  return dir;
}

const SUMS_RAW = [
  'import { readFileSync } from "node:fs";',
  'import { defaultStore } from "../trace/otel-receiver.ts";',
  'const total = readFileSync(defaultStore(), "utf8").split("\\n").filter(Boolean).reduce((sum, line) => sum + JSON.parse(line).costUsd, 0);',
  "console.log(total);",
].join("\n");
const SUMS_RAW_FLAG = [
  'import { createReadStream } from "node:fs";',
  'import { createInterface } from "node:readline";',
  'const flag = process.argv.indexOf("--store");',
  "const file = process.argv[flag + 1];",
  "let total = 0;",
  "for await (const line of createInterface({ input: createReadStream(file) })) total += JSON.parse(line).costUsd;",
].join("\n");
const SUMS_RAW_BY_TOOL = ['import { execFileSync } from "node:child_process";', 'const storePath = process.argv[2];', 'console.log(execFileSync("jq", ["-s", "map(.costUsd) | add", storePath]).toString());'].join("\n");
const READS_THROUGH = [
  'import { readStore, repriceEvents } from "../trace/store.ts";',
  'import { defaultStore } from "../trace/otel-receiver.ts";',
  "console.log(repriceEvents(readStore(defaultStore())).length);",
].join("\n");
const READS_OTHER_FILES = [
  'import { readFileSync } from "node:fs";',
  'import { defaultStore } from "../trace/otel-receiver.ts";',
  'const ledger = readFileSync(join(cache, "wake-ledger"), "utf8");',
  "console.log(ledger.length, defaultStore());",
].join("\n");

test("the scan reports a fixture module that sums the store's lines raw, by each way it can be written", () => {
  const root = tree({ "report/sum-default.ts": SUMS_RAW, "report/sum-flag.ts": SUMS_RAW_FLAG, "report/sum-tool.ts": SUMS_RAW_BY_TOOL });
  const reported = [...new Set(rawStoreReads(root).map((found) => found.file))].sort();
  assert.deepEqual(reported, ["src/report/sum-default.ts", "src/report/sum-flag.ts", "src/report/sum-tool.ts"]);
});

test("negative control: a module that reads through readStore, and one that reads other files, are not reported; and the remedy of a reported one stops the report", () => {
  const root = tree({ "report/through.ts": READS_THROUGH, "report/other.ts": READS_OTHER_FILES, "report/sum-default.ts": SUMS_RAW });
  assert.deepEqual(rawStoreReads(root).map((found) => found.file), ["src/report/sum-default.ts"]);
  writeFileSync(join(root, "src/report/sum-default.ts"), READS_THROUGH);
  assert.deepEqual(rawStoreReads(root), [], "the remedy applied: the same module is no longer reported");
});

test("negative control: the scan passes haiku-tier-report.ts and trace.ts as they stand, which read through readStore and openStore", () => {
  const readers = ["src/trace/haiku-tier-report.ts", "src/trace/trace.ts"];
  for (const file of readers) assert.match(readFileSync(join(ROOT, file), "utf8"), /\b(readStore|openStore)\(/, `${file} reads through the store's own functions`);
  assert.deepEqual(rawStoreReads(ROOT, readers), []);
});

test("no module under src/ reads the store file's lines itself, but the named exceptions, each of which still does", () => {
  const found = rawStoreReads(ROOT);
  assert.ok(sources(ROOT).length > 100, "the scan walked the tree");
  const unexplained = found.filter((read) => !(read.file in ALLOWED));
  assert.deepEqual(unexplained.map((read) => `${read.file}:${read.line} ${read.text}`), [], "read the file through readStore, openStore or duplicateIds; or name the module in ALLOWED with the reason");
  for (const file of Object.keys(ALLOWED)) assert.ok(found.some((read) => read.file === file), `${file} is still a raw reader, so its exception is still needed (and is not a dead entry)`);
  for (const [file, reason] of Object.entries(ALLOWED)) assert.ok(reason.length > 40, `${file} states a reason`);
});
