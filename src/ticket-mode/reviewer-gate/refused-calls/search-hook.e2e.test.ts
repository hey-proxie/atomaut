/** HEY-482: the real `ticket:search-hook` command, and the conversation with `codex app-server`, a stand-in for Codex answering it. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { codexReview } from "../../../run-eval/codex-reviewer.ts";
import type { SearchRoots } from "../../wide-search/wide-search.types.ts";
import { codexHookCommand } from "./search-hook.ts";
import type { Making } from "./search-hook.types.ts";
import { codexHookArguments } from "./search-hook-start.ts";

const ROOTS: SearchRoots = { home: "/srv/u", guarded: ["/srv/u"], siblings: [], clones: [] };
const BIN = fileURLToPath(new URL("../../../bin.ts", import.meta.url));

const hook = (command: string) => spawnSync(process.execPath, [BIN, "ticket:search-hook", JSON.stringify(ROOTS)],
  { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: "/srv/u/reviews/one" }), encoding: "utf8" });

test("ticket:search-hook exits 2 with the refusal on stderr for a wide search, and 0 for a narrow one", () => {
  const refused = hook("rg nothing /srv/u");
  assert.equal(refused.status, 2, refused.stderr);
  assert.match(refused.stderr, /^refused, because `rg` would read everything under `\/srv\/u`/);
  const allowed = hook("rg nothing /srv/u/reviews/one");
  assert.deepEqual([allowed.status, allowed.stderr], [0, ""]);
});

/** A `codex` that says its version and lists back the hook its `-c` gave it, to a conversation in the protocol's order and with its fields. */
const STAND_IN = String.raw`#!${process.execPath}
if (process.argv[2] === "--version") { console.log("codex-cli stand-in"); process.exit(0); }
const command = JSON.parse(/command=("(?:[^"\\]|\\.)*")/.exec(process.argv[4])[1]);
let ready = false;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === 1 && method === "initialize" && params.clientInfo.name && params.clientInfo.version) console.log(JSON.stringify({ id, result: {} }));
  if (method === "initialized") ready = true;
  if (id === 2 && method === "hooks/list" && params && ready) console.log(JSON.stringify({ id, result: { data: [{ hooks: [{ key: "k", command, source: "sessionFlags", currentHash: "sha256:e2e" }] }] } }));
});
`;

/** `ask` with `directory` first on PATH. */
async function onPath<T>(directory: string, ask: Making<T>): Promise<T> {
  const before = process.env.PATH;
  process.env.PATH = `${directory}${delimiter}${before ?? ""}`;
  return restoring(ask, before);
}

/** What `ask` gives, with PATH put back to `before` afterwards. */
async function restoring<T>(ask: Making<T>, before: string | undefined): Promise<T> {
  try {
    return await ask();
  } finally {
    process.env.PATH = before;
  }
}

test("the flags carry the key and hash that codex app-server lists for the hook", async () => {
  const directory = temporaryDirectory("codex-stand-in-");
  writeFileSync(join(directory, "codex"), STAND_IN);
  chmodSync(join(directory, "codex"), 0o755);
  const flags = await onPath(directory, () => codexHookArguments(ROOTS));
  assert.equal(flags[3], `hooks.state={"k"={trusted_hash="sha256:e2e"}}`);
});

/** A `codex` whose app-server never answers, ignores SIGTERM and leaves a child holding its output. */
const SILENT_STAND_IN = `#!${process.execPath}
process.on("SIGTERM", () => {});
require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 4000)"], { stdio: ["ignore", "inherit", "ignore"] });
setTimeout(() => {}, 4000);
`;

test("an app-server that never answers is given up on, so the reviewer's start goes on", async () => {
  const directory = temporaryDirectory("codex-silent-");
  writeFileSync(join(directory, "codex"), SILENT_STAND_IN);
  chmodSync(join(directory, "codex"), 0o755);
  const asked = onPath(directory, () => codexHookArguments({ ...ROOTS, home: "/silent" }, { version: async () => "silent", answerMs: 500 }));
  await assert.rejects(asked, /did not list its hooks within 500 ms/);
});

const version = async (): Promise<string> => "other";

/** A `codex` that writes the arguments `exec` was given as its last message, and whose app-server answers with an error. */
const RECORDING_STAND_IN = `#!${process.execPath}
const { argv } = process;
if (argv[2] === "exec") require("node:fs").writeFileSync(argv[argv.indexOf("--output-last-message") + 1], JSON.stringify(argv.slice(2)));
else require("node:readline").createInterface({ input: process.stdin }).on("line", () => console.log(JSON.stringify({ id: 1, error: "not today" })));
`;

/** A folder that holds the recording stand-in as `codex`. */
function recordingCodex(): string {
  const directory = temporaryDirectory("codex-recording-");
  writeFileSync(join(directory, "codex"), RECORDING_STAND_IN);
  chmodSync(join(directory, "codex"), 0o755);
  return directory;
}

/** `ask` with a temporary folder of its own, which is removed: the review leaves its reply there. */
async function withReplyFolder<T>(ask: Making<T>): Promise<T> {
  const before = process.env.TMPDIR;
  process.env.TMPDIR = temporaryDirectory("codex-reply-");
  return puttingBack(ask, before);
}

/** What `ask` gives, with TMPDIR put back to `before` afterwards. */
async function puttingBack<T>(ask: Making<T>, before: string | undefined): Promise<T> {
  try {
    return await ask();
  } finally {
    process.env.TMPDIR = before;
  }
}

test("a review's flags reach codex exec before its prompt", async () => {
  const ask = { cwd: "/tmp", prompt: "read it", model: "m", effort: "low" };
  const given = JSON.parse(await withReplyFolder(() => onPath(recordingCodex(), () => codexReview(ask, ["-c", "hooks.marker"])))) as string[];
  assert.ok(given.indexOf("hooks.marker") > 0 && given.indexOf("hooks.marker") < given.indexOf("read it"), given.join(" "));
});

test("an app-server that answers with an error, and a codex that is not there, each say why", async () => {
  await assert.rejects(onPath(recordingCodex(), () => codexHookArguments({ ...ROOTS, home: "/error" }, { version })), /answered "not today"/);
  const before = process.env.PATH;
  process.env.PATH = temporaryDirectory("codex-none-");
  await assert.rejects(restoring(() => codexHookArguments({ ...ROOTS, home: "/none" }, { version }), before), /ENOENT/);
});

test("the command line Codex runs keeps a folder with a quote in its name whole", () => {
  const quoted = "/srv/it's";
  const run = spawnSync("sh", ["-c", codexHookCommand({ ...ROOTS, guarded: [quoted] })],
    { input: JSON.stringify({ tool_name: "Bash", tool_input: { command: 'rg x "/srv/it\'s"' }, cwd: "/srv" }), encoding: "utf8" });
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /^refused, because/);
});
