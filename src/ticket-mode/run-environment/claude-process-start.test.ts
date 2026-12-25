// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr and /proc are fakes; nothing is read from the machine
/** HEY-182: when a pane's Claude process started, from `/proc/<pid>/stat` and `/proc/stat`'s `btime`, so work of an earlier process is not read as live. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { claudeStartedAt, livePaneClaudeStart } from "./claude-process-start.ts";

/** A real-shaped `/proc/<pid>/stat` line whose command name holds spaces and parentheses, and whose start time is `started` ticks after boot (field 22). */
const statOf = (started: number) => `4242 (claude (code) x) S 1 4242 4242 0 -1 4194560 1000 0 0 0 10 5 0 0 20 0 12 0 ${started} 1000000 5000 18446744073709551615 0 0 0 0 0 0 0 0 0 0 0 0 17 3 0 0 0 0 0`;
const PROC_STAT = "cpu  1 2 3 4\nintr 1\nbtime 1766000000\nprocesses 99\n";
const processInfo = (processes: readonly Record<string, unknown>[]) => JSON.stringify({ result: { process_info: { foreground_processes: processes } } });

test("HEY-182: claudeStartedAt adds the ticks after boot to the boot time, for a name with spaces and parentheses", () => {
  assert.equal(claudeStartedAt(statOf(123_456), PROC_STAT), 1_766_000_000_000 + 1_234_560);
  assert.equal(claudeStartedAt(statOf(500), PROC_STAT, 1000), 1_766_000_000_000 + 500);
});

test("HEY-182: claudeStartedAt is null for a missing btime or a stat that does not parse", () => {
  assert.equal(claudeStartedAt(statOf(1), "cpu 1 2 3\n"), null, "no btime");
  assert.equal(claudeStartedAt("not a stat line", PROC_STAT), null, "no stat");
});

/** A reader of `files`, by path, that rejects for a path it does not hold. */
const reader = (files: Record<string, string>) => async (path: string) => {
  const text = files[path];
  if (text === undefined) throw new Error(`ENOENT ${path}`);
  return text;
};

test("HEY-182: livePaneClaudeStart reads the pane's claude pid from herdr and its start from /proc", async () => {
  const asked: string[][] = [];
  const herdr = async (arguments_: string[]) => { asked.push(arguments_); return processInfo([{ name: "zsh", pid: 1 }, { name: "claude", pid: 4242 }]); };
  const files = { "/proc/4242/stat": statOf(100), "/proc/stat": PROC_STAT };
  assert.equal(await livePaneClaudeStart(herdr, "s1", reader(files))("w1:p1"), 1_766_000_000_000 + 1000, "POSITIVE");
  assert.deepEqual(asked[0], ["--session", "s1", "pane", "process-info", "--pane", "w1:p1"]);
});

const claude = async () => processInfo([{ name: "claude", pid: 4242 }]);
const herdrRefusing = async () => { throw new Error("herdr refused"); };

test("HEY-182: livePaneClaudeStart is null when herdr fails, lists no claude process, or a /proc read fails", async () => {
  const files = { "/proc/4242/stat": statOf(100), "/proc/stat": PROC_STAT };
  assert.equal(await livePaneClaudeStart(herdrRefusing, "s1", reader(files))("w1:p1"), null, "herdr fails");
  assert.equal(await livePaneClaudeStart(async () => processInfo([{ name: "zsh", pid: 1 }]), "s1", reader(files))("w1:p1"), null, "no claude process");
  assert.equal(await livePaneClaudeStart(claude, "s1", reader({ "/proc/stat": PROC_STAT }))("w1:p1"), null, "the pid's stat is gone");
  const onlyPidStat = reader({ "/proc/4242/stat": statOf(100) });
  assert.equal(await livePaneClaudeStart(claude, "s1", onlyPidStat)("w1:p1"), null, "/proc/stat is unreadable");
});
