// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every transcript below is a fixture; `requestsOf` and `summarise` are pure and call no `gh`
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DEFINITIONS, MIXED, NOT_DERIVABLE, PROMPT, Request, SEVERAL_COMMANDS, START_OF_WINDOW, UNPARSED, commandName, commandOf, messagesOf, parseArgs, readGrowth, renderGrowth, requestsOf, sessionOfTranscript, summarise } from "./growth.ts";

/** The fixtures' clock. */
const T0 = Date.parse("2026-10-05T00:00:00Z");
const stamp = (n: number) => new Date(T0 + n * 1000).toISOString();
const lines = (records: any[]) => `${records.map((record: any) => JSON.stringify(record)).join("\n")}\n`;

const order = (n: number, session = "worker-9") => ({ type: "user", timestamp: stamp(n), message: { role: "user", content: `<pasted_content id="a">You are \`${session}\`. Row #9.</pasted_content id="a">` } });
const prompt = (n: number) => ({ type: "user", timestamp: stamp(n), message: { role: "user", content: "carry on" } });
const results = (n: number, { sidechain = false }: { sidechain?: boolean } = {}) => ({ type: "user", timestamp: stamp(n), isSidechain: sidechain, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } });
const compaction = (n: number) => ({ type: "user", timestamp: stamp(n), isCompactSummary: true, message: { role: "user", content: "summary of the work so far" } });
const cleared = (n: number) => ({ type: "user", timestamp: stamp(n), isMeta: true, message: { role: "user", content: "<command-name>/clear</command-name>" } });
const boundary = (n: number) => ({ type: "system", subtype: "compact_boundary", timestamp: stamp(n) });
/**
 * One API message; `blocks` > 1 writes it once per content block, as the harness does. `usage.cache_read_input_tokens` is what the fixture is about.
 * @param second the second the message is written at
 * @param spec the message's fields
 * @param spec.id the API message id
 * @param spec.read the cache reads its usage reports
 * @param spec.tools the names of the tools it calls, in order
 * @param spec.blocks how many content blocks it is written as
 */
const message = (second: number, { id, read, tools = [], commands = [], output = 5, sidechain = false, blocks = 1 }: { id: string; read: number; tools: string[]; blocks?: number; }) => Array.from({ length: blocks }, (_, block) => ({
  type: "assistant", timestamp: stamp(second + block / 10), isSidechain: sidechain,
  message: {
    id, model: "claude-sonnet-5-5", role: "assistant",
    content: [...tools.map((name, i) => ({ type: "tool_use", id: `u-${id}-${name}-${i}`, name, input: name === "Bash" && commands[i] !== undefined ? { command: commands[i] } : {} })), ...(tools.length === 0 ? [{ type: "text", text: "done" }] : [])],
    usage: { input_tokens: 2, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: 1000 },
  },
}));
/**
 * A message and the result of its tool calls, which is what separates two requests in an ordinary run.
 * @param n the second the message is written at
 * @param spec the message's fields, as `message` takes them
 * @param spec.id the API message id
 * @param spec.read the cache reads its usage reports
 * @param spec.tools the names of the tools it calls, in order
 * @param spec.sidechain whether it belongs to a subagent's thread
 * @param spec.commands the command of each Bash call, by position
 * @param spec.output the output tokens its usage reports
 * @param spec.blocks how many content blocks it is written as
 */
const step = (n: number, spec: { id?: any; read?: any; tools?: any; sidechain?: any; commands?: any; output?: any; blocks?: any; }) => [...message(n, spec), ...(spec.tools?.length ? [results(n + 0.5, { sidechain: spec.sidechain })] : [])];

/** A reading that blamed the tool called by the request BEFORE the one measured would call m3's 250 `Grep`; the assertions on it are the negative control of the attribution. */
const WORKER = lines([
  order(0),
  ...step(1, { id: "m0", read: 0, tools: ["Read"] }),
  ...step(2, { id: "m1", read: 100, tools: ["Bash"] }),
  ...step(3, { id: "m2", read: 150, tools: ["Grep"] }),
  ...step(4, { id: "m3", read: 400, tools: ["Bash", "Read"] }),
  ...step(5, { id: "m4", read: 410 }),
]);
const byId = (requests: Request[]) => Object.fromEntries(requests.map((request: { id: any; }) => [request.id, request]));

test("a request's growth is the difference of consecutive cache reads, attributed to the tool before the request that wrote it", () => {
  const requestsById = byId(requestsOf(WORKER, "worker-9"));
  assert.deepEqual([requestsById.m1.growth, requestsById.m2.growth, requestsById.m3.growth, requestsById.m4.growth], [100, 50, 250, 10]);
  assert.deepEqual([requestsById.m1.tool, requestsById.m2.tool, requestsById.m3.tool, requestsById.m4.tool], [START_OF_WINDOW, "Read", "Bash", "Grep"]);
  assert.notEqual(requestsById.m3.tool, "Grep");
  assert.notEqual(requestsById.m2.tool, "Bash");
});

test("a message written once per content block is one request, and its last block's usage is the one read", () => {
  const split = lines([order(0), ...message(1, { id: "a", read: 0, tools: ["Read"], blocks: 3 }), results(2), ...step(3, { id: "b", read: 70 })]);
  const requests = requestsOf(split, "worker-9");
  assert.equal(requests.length, 2);
  assert.equal(requests[1].growth, 70);
  assert.equal(messagesOf([]).length, 0);
});

test("parallel calls of two different tools are `mixed` with the names kept, and the same tool twice is that tool", () => {
  const requestsById = byId(requestsOf(WORKER, "worker-9"));
  const longer = lines([order(0), ...step(1, { id: "x0", read: 0, tools: ["Read", "Bash"] }), ...step(2, { id: "x1", read: 10, tools: ["Bash"] }), ...step(3, { id: "x2", read: 20, tools: ["Bash", "Bash"] }), ...step(4, { id: "x3", read: 60 }), ...step(5, { id: "x4", read: 70 })]);
  const longerById = byId(requestsOf(longer, "worker-9"));
  assert.equal(longerById.x2.tool, MIXED);
  assert.deepEqual(longerById.x2.calls, ["Bash", "Read"]);
  assert.equal(longerById.x3.tool, "Bash");
  assert.equal(longerById.x4.tool, "Bash");
  assert.equal(requestsById.m4.tool, "Grep");
});

test("an order or a prompt between two requests is the cause, not the tool before it", () => {
  const interrupted = lines([order(0), ...step(1, { id: "p0", read: 0, tools: ["Read"] }), prompt(2), ...message(3, { id: "p1", read: 100, tools: ["Bash"] }), results(3.5), ...step(4, { id: "p2", read: 130 }), ...step(5, { id: "p3", read: 140 })]);
  const requestsById = byId(requestsOf(interrupted, "worker-9"));
  assert.equal(requestsById.p1.tool, START_OF_WINDOW);
  assert.equal(requestsById.p2.tool, PROMPT);
  assert.equal(requestsById.p3.tool, "Bash");
});

test("the first request of a session and the first after a compaction or a clear have no growth: not derivable, never 0", () => {
  for (const [name, marker, why] of [["summary", compaction(3), NOT_DERIVABLE.AFTER_COMPACTION], ["boundary", boundary(3), NOT_DERIVABLE.AFTER_COMPACTION], ["clear", cleared(3), NOT_DERIVABLE.AFTER_CLEAR]]) assertNoGrowthAcross(String(name), marker, why);
  const flat = byId(requestsOf(lines([order(0), ...step(1, { id: "a", read: 100, tools: ["Read"] }), ...step(2, { id: "b", read: 100, tools: ["Bash"] })]), "worker-9"));
  assert.equal(flat.b.growth, 0);
  assert.equal(flat.b.reason, null);
});

/**
 * The window after a break is differenced against its own first request, not the one before it. The request right after the break is not 0 growth: 0 - 5200 would be -5200, and a 0 would read as a request that grew nothing.
 * @param name the test's label, printed with each failure
 * @param marker the record that breaks the window: a compaction, a clear or a boundary
 * @param why the not-derivable reason the request right after the break must carry
 */
function assertNoGrowthAcross(name: string, marker: unknown, why: unknown) {
  const text = lines([order(0), ...step(1, { id: "a", read: 5000, tools: ["Read"] }), ...step(2, { id: "b", read: 5200, tools: ["Bash"] }), marker, ...step(4, { id: "c", read: 0, tools: ["Bash"] }), ...step(5, { id: "d", read: 900 })]);
  const requestsById = byId(requestsOf(text, "worker-9"));
  assert.equal(requestsById.a.growth, null, name);
  assert.equal(requestsById.a.reason, NOT_DERIVABLE.FIRST, name);
  assert.equal(requestsById.c.growth, null, name);
  assert.equal(requestsById.c.reason, why, name);
  assert.equal(requestsById.d.growth, 900, name);
  assert.equal(requestsById.d.tool, START_OF_WINDOW, name);
}

test("a fall in cache read is not growth, and the request after it holds a rewrite of the window, not a tool result", () => {
  const expired = lines([order(0), ...step(1, { id: "a", read: 900, tools: ["Read"] }), ...step(2, { id: "b", read: 1000, tools: ["Bash"] }), ...step(3, { id: "c", read: 0, tools: ["Bash"] }), ...step(4, { id: "d", read: 1200, tools: ["Read"] }), ...step(5, { id: "e", read: 1300 })]);
  const requestsById = byId(requestsOf(expired, "worker-9"));
  assert.equal(requestsById.b.growth, 100);
  assert.deepEqual([requestsById.c.growth, requestsById.c.reason], [null, NOT_DERIVABLE.SHRANK]);
  assert.deepEqual([requestsById.d.growth, requestsById.d.reason], [null, NOT_DERIVABLE.REWRITTEN]);
  assert.equal(requestsById.e.growth, 100);
});

test("sidechain requests are their own thread: not between the parent's, and not counted into its growth", () => {
  const withSide = lines([
    order(0),
    ...step(1, { id: "m0", read: 0, tools: ["Agent"] }),
    ...step(1.2, { id: "s0", read: 0, tools: ["Read"], sidechain: true }),
    ...step(1.4, { id: "s1", read: 90_000, tools: ["Read"], sidechain: true }),
    ...step(2, { id: "m1", read: 100, tools: ["Bash"] }),
    ...step(2.2, { id: "s2", read: 95_000, sidechain: true }),
    ...step(3, { id: "m2", read: 150, tools: ["Bash"] }),
    ...step(4, { id: "m3", read: 170 }),
  ]);
  const requests = requestsOf(withSide, "worker-9");
  const requestsById = byId(requests);
  assert.deepEqual([requestsById.m1.growth, requestsById.m2.growth, requestsById.m3.growth], [100, 50, 20]);
  assert.deepEqual([requestsById.m1.tool, requestsById.m2.tool, requestsById.m3.tool], [START_OF_WINDOW, "Agent", "Bash"]);
  assert.deepEqual([requestsById.s0.growth, requestsById.s0.reason, requestsById.s1.growth, requestsById.s2.growth], [null, NOT_DERIVABLE.FIRST, 90_000, 5000]);
  assert.equal(requestsById.s1.thread, "side");
  const summary = summarise(requests);
  assert.equal(summary.sidechainRequests, 3);
  assert.equal(summary.tokens, 100 + 50 + 20);
  const without = requestsOf(lines([order(0), ...step(1, { id: "m0", read: 0, tools: ["Agent"] }), ...step(2, { id: "m1", read: 100, tools: ["Bash"] }), ...step(3, { id: "m2", read: 150, tools: ["Bash"] }), ...step(4, { id: "m3", read: 170 })]), "worker-9");
  assert.deepEqual(without.map((request) => request.growth), [requestsById.m0, requestsById.m1, requestsById.m2, requestsById.m3].map((request) => request.growth));
});

test("a table is a share of what could be read, and says how much that was", () => {
  const summary = summarise(requestsOf(WORKER, "worker-9"));
  assert.equal(summary.requests, 5);
  assert.equal(summary.read, 4);
  assert.equal(summary.tokens, 410);
  assert.equal(summary.coverage, 4 / 5);
  assert.deepEqual(summary.notDerivable, { first: 1 });
  assert.deepEqual(summary.byTool.map(({ name, tokens }) => [name, tokens]), [["Bash", 250], [START_OF_WINDOW, 100], ["Read", 50], ["Grep", 10]]);
  assert.equal(summary.byTool.reduce((sum, row) => sum + row.share, 0).toFixed(9), "1.000000000");
  assert.equal(summary.bySession.length, 1);
  assert.equal(summary.bySession[0].name, "worker-9");
  const none = summarise(requestsOf(lines([order(0), ...step(1, { id: "only", read: 10, tools: ["Read"] })]), "worker-9"));
  assert.deepEqual([none.tokens, none.byTool.length, none.coverage], [0, 0, 0]);
});

test("the seat is the one the first order names, and a result that quotes another seat's brief does not rename it", () => {
  assert.equal(sessionOfTranscript(WORKER), "worker-9");
  const quoted = lines([...message(1, { id: "q", read: 0, tools: ["Read"] }), { ...results(2), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "You are `worker-77`" }] } }, order(3, "worker-5")]);
  assert.equal(sessionOfTranscript(quoted), "worker-5");
  assert.equal(sessionOfTranscript(lines([prompt(0)])), null);
});

test("reading a directory: the window and the seat filter select requests, and the request before the window still anchors the first one in it", () => {
  const root = mkdtempSync(join(tmpdir(), "growth-"));
  try {
    writeSeatTranscripts(join(root, "-home-agent-repos-wt-9"));
    assertWindowAndSeatSelect(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function writeSeatTranscripts(project: string) {
  mkdirSync(project);
  writeFileSync(join(project, "w.jsonl"), WORKER);
  writeFileSync(join(project, "c.jsonl"), lines([order(0, "ceo"), ...step(1, { id: "c0", read: 0, tools: ["Read"] }), ...step(2, { id: "c1", read: 500 })]));
  writeFileSync(join(project, "old.jsonl"), WORKER);
  utimesSync(join(project, "old.jsonl"), new Date(T0 - 10 * 86_400_000), new Date(T0 - 10 * 86_400_000));
}

/**
 * The window's end is exclusive, so m4 at +5s is left out, and a transcript last written before the window is not read. m1, before the window, is what m2 is differenced against.
 * @param root the temporary directory holding the transcripts
 */
function assertWindowAndSeatSelect(root: string) {
  const query = { from: T0 + 3000, to: T0 + 5000, root, sessions: "^worker-[0-9]+$" };
  const { requests, transcripts } = readGrowth(query);
  assert.deepEqual(requests.map((request) => request.id), ["m2", "m3"]);
  assert.equal(requests[0].growth, 50);
  assert.equal(transcripts, 1);
  assert.equal(readGrowth({ ...query, sessions: "^ceo$" }).transcripts, 1);
}

test("the arguments name a window and refuse an empty or backwards one", () => {
  assert.deepEqual(parseArgs(["--from=2026-10-01T00:00:00Z", "--to=2026-10-02T00:00:00Z", "--root=/x"]),
    { from: Date.parse("2026-10-01T00:00:00Z"), to: Date.parse("2026-10-02T00:00:00Z"), root: "/x", sessions: "^worker-[0-9]+$" });
  assert.throws(() => parseArgs(["--to=2026-10-02T00:00:00Z"]), /--from and --to/);
  assert.throws(() => parseArgs(["--from=2026-10-02T00:00:00Z", "--to=2026-10-01T00:00:00Z"]), /from < to/);
});

test("the report names its window, its population and what it could not read", () => {
  const text = renderGrowth(summarise(requestsOf(WORKER, "worker-9")), { from: T0, to: T0 + 86_400_000, root: "/r", sessions: "^worker-[0-9]+$", transcripts: 1 });
  assert.match(text, /Window 2026-10-05T00:00:00\.000Z to 2026-10-06T00:00:00\.000Z/);
  assert.match(text, /5 main-thread requests; growth was derivable for 4 \(80\.0%\) and totals 410 tokens\. Not derivable: first 1\./);
  assert.match(text, /\| Bash \| 1 \| 250 \| 61\.0% \| 250 \|/);
  assert.ok(DEFINITIONS.some((definition) => definition.includes("never 0")));
});

test("a marker resets the window of the thread it is written in: a subagent's own compaction or clear is not derivable, and neither thread's is the other's", () => {
  const side = (marker: string|{ type: string; timestamp: string; isCompactSummary: boolean; message: { role: string; content: string; }; }|{ type: string; timestamp: string; isMeta: boolean; message: { role: string; content: string; }; }|{ type: string; subtype: string; timestamp: string; }) => ({ ...marker, isSidechain: true });
  const run = (marker: string|{ type: string; timestamp: string; isCompactSummary: boolean; message: { role: string; content: string; }; }|{ type: string; timestamp: string; isMeta: boolean; message: { role: string; content: string; }; }|{ type: string; subtype: string; timestamp: string; }) => byId(requestsOf(lines([
    order(0),
    ...step(1, { id: "m0", read: 0, tools: ["Agent"] }),
    ...step(1.2, { id: "s0", read: 100, tools: ["Read"], sidechain: true }),
    marker,
    ...step(1.6, { id: "s1", read: 110, tools: ["Read"], sidechain: true }),
    ...step(2, { id: "m1", read: 100, tools: ["Bash"] }),
    ...step(3, { id: "m2", read: 150 }),
  ]), "worker-9"));
  const assertResetsOnlyItsThread = (name: string, marker: Parameters<typeof run>[0], why: unknown) => {
    const own = run(side(marker));
    assert.deepEqual([own.s1.growth, own.s1.reason], [null, why], name);
    assert.deepEqual([own.m1.growth, own.m2.growth], [100, 50], name);
    const parents = run(marker);
    assert.deepEqual([parents.s1.growth, parents.s1.reason], [10, null], name);
    assert.deepEqual([parents.m1.growth, parents.m1.reason], [null, why], name);
  };
  for (const [name, marker, why] of [["summary", compaction(1.4), NOT_DERIVABLE.AFTER_COMPACTION], ["boundary", boundary(1.4), NOT_DERIVABLE.AFTER_COMPACTION], ["clear", cleared(1.4), NOT_DERIVABLE.AFTER_CLEAR]]) assertResetsOnlyItsThread(name as string, marker as Parameters<typeof run>[0], why);
});

/**
 * The by-command fixture `SHELL` is built from these. Every request's writer is a Bash call with a command of its own, so request k is blamed on the command of request k-2.
 * Cache reads rise by 10 each request, so each request's growth is 10.
 * A quoted `|` or `;` does not end a Bash command.
 */
const COMMANDS = ["git status", "gh issue view 12 --json title", "gh pr list --state open", "grep -rn foo src | head -20", "cd /tmp/x && git log -3", "S=/tmp/y; sed -n '1,5p' f", "echo \"unclosed", "git status", "git diff", "ls", "ls"];
const SHELL = lines([
  order(0),
  ...COMMANDS.flatMap((command, i) => step(i + 1, { id: `b${i}`, read: i * 10, tools: ["Bash"], commands: [command] })),
  ...step(COMMANDS.length + 1, { id: "tail0", read: COMMANDS.length * 10 }),
  ...step(COMMANDS.length + 2, { id: "tail1", read: COMMANDS.length * 10 + 10 }),
]);

test("the first command of a Bash call names it: `gh` and `git` by their first subcommand, a chain by its first command, setup skipped, and what cannot be read is (unparsed)", () => {
  const named = Object.fromEntries(COMMANDS.map((command) => [command, commandName(command)]));
  assert.equal(named["git status"], "git status");
  assert.equal(named["gh issue view 12 --json title"], "gh issue");
  assert.equal(named["gh pr list --state open"], "gh pr");
  assert.equal(named["grep -rn foo src | head -20"], "grep");
  assert.equal(commandName("ls && rm x"), "ls");
  assert.equal(named["cd /tmp/x && git log -3"], "git log");
  assert.equal(named["S=/tmp/y; sed -n '1,5p' f"], "sed");
  assert.equal(named["echo \"unclosed"], UNPARSED);
  assert.deepEqual([commandName("git -C /w log"), commandName("gh -R a/b pr view 3"), commandName("/usr/bin/git diff"), commandName("FOO=1 pnpm run lint"), commandName("(pnpm install 2>&1 | tail)")], ["git log", "gh pr", "git diff", "pnpm run", "pnpm install"]);
  assert.deepEqual([commandName("node -e 'x'"), commandName("node src/a.mjs"), commandName("cd /x"), commandName(""), commandName("$(foo)")], ["node -e", "node a.mjs", "cd", UNPARSED, UNPARSED]);
  assert.equal(commandName("grep -n 'a|b' f"), "grep");
  assert.equal(commandName("git commit -m \"a; b\""), "git commit");
});

test("parallel Bash calls of different commands are `(several commands)`, and the same command twice is that command", () => {
  const request = (commands: string[]) => ({ commands });
  assert.equal(commandOf(request(["git status", "gh pr list"])), SEVERAL_COMMANDS);
  assert.equal(commandOf(request(["git status", "git status -s"])), "git status");
  assert.equal(commandOf(request([])), UNPARSED);
});

test("--by-command splits the Bash row, and its rows SUM to the Bash line of the table over the same requests", () => {
  const requests = requestsOf(SHELL, "worker-9");
  const summary = summarise(requests);
  const bash = summary.byTool.find((row) => row.name === "Bash");
  const sum = (rows: any[], field: string) => rows.reduce((total: any, row: { [x: string]: any; }) => total + row[field], 0);
  assert.equal(sum(summary.byCommand, "tokens"), bash.tokens);
  assert.equal(sum(summary.byCommand, "requests"), bash.requests);
  assert.equal(summary.bashTokens, bash.tokens);
  const named = Object.fromEntries(summary.byCommand.map((row) => [row.name, row.requests]));
  assert.deepEqual(named, { "git status": 2, "gh issue": 1, "gh pr": 1, grep: 1, "git log": 1, sed: 1, [UNPARSED]: 1, "git diff": 1, ls: 2 });
  assert.equal(sum(summary.byCommand, "share").toFixed(9), "1.000000000");
  const lossy = { ...summary, byCommand: summary.byCommand.slice(1) };
  assert.notEqual(sum(lossy.byCommand, "tokens"), bash.tokens);
  assert.match(renderGrowth(lossy, { from: T0, to: T0 + 86_400_000, root: "/r", sessions: "x", transcripts: 1, byCommand: true }), /NOT EQUAL/);
  assert.match(renderGrowth(summary, { from: T0, to: T0 + 86_400_000, root: "/r", sessions: "x", transcripts: 1, byCommand: true }), /: EQUAL\./);
});

test("without --by-command the printed table is the one it always was; with it, the same text plus the Bash section", () => {
  const summary = summarise(requestsOf(WORKER, "worker-9"));
  const reading = { from: T0, to: T0 + 86_400_000, root: "/r", sessions: "^worker-[0-9]+$", transcripts: 1 };
  const plain = renderGrowth(summary, reading);
  assert.doesNotMatch(plain, /Bash by command/);
  const split = renderGrowth(summary, { ...reading, byCommand: true });
  assert.match(split, /## Bash by command/);
  assert.equal(split.replace(/## Bash by command[\s\S]*?(?=## By session)/, ""), plain);
});

test("the command refuses a flag it does not know and names --by-command as one it does", () => {
  const root = mkdtempSync(join(tmpdir(), "growth-cli-"));
  try {
    writeShellTranscript(join(root, "p"));
    assertFlagsGuarded(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function writeShellTranscript(project: string) {
  mkdirSync(project);
  writeFileSync(join(project, "s.jsonl"), SHELL);
}

function assertFlagsGuarded(root: string) {
  const run = (...flags: (string|undefined)[]) => spawnSync(process.execPath, [new URL("./growth.ts", import.meta.url).pathname, `--from=${stamp(0)}`, `--to=${stamp(100)}`, `--root=${root}`, ...flags], { encoding: "utf8" });
  const split = run("--by-command");
  assert.equal(split.status, 0, split.stderr);
  assert.match(split.stdout, /\| git status \| 2 \|/);
  assert.match(split.stdout, /: EQUAL\./);
  const typo = run("--by-comand");
  assert.notEqual(typo.status, 0);
  assert.match(typo.stderr, /--by-comand/);
  assert.match(typo.stderr, /--by-command/);
  assert.doesNotMatch(run().stdout, /Bash by command/);
}
