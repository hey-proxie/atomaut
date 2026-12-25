// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the ledger's readers are called on lines written here; no program starts.
/** The half of the `gh` call ledger that READS it. The wrapper that writes it is run in `gh-call-ledger.e2e.test.ts`. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { callerScript, SESSION_SHELL, renderReport, topCallers } from "../gh-ledger/top-callers.ts";
import { parseLedger, parseLine } from "../gh-ledger/parse-ledger.ts";

const NOW = "2026-10-04T14:00:00Z";
const WORKERS = "a11ign-ai-workers";

test("#3589: a line written BEFORE the id was added (8 fields) still parses, to the same entry it always did, and a 9-field line is the same entry plus the id", () => {
  const OLD = ["2026-10-04T14:00:00Z", WORKERS, "graphql", "3", "0", "api graphql", "w3", "/usr/bin/zsh -c source /home/agent/.claude/shell-snapshots/snapshot-zsh-1-a.sh"].join("\t");
  const before = { time: "2026-10-04T14:00:00Z", account: WORKERS, resource: "graphql", cost: 3, status: 0, command: "api graphql", workspace: "w3",
    caller: "/usr/bin/zsh -c source /home/agent/.claude/shell-snapshots/snapshot-zsh-1-a.sh" };
  assert.deepEqual(parseLine(OLD), before, "exactly the entry of before: no `sessionId` key, not even an undefined one");
  assert.deepEqual(parseLine(`${OLD}\tsess-1`), { ...before, sessionId: "sess-1" });
  assert.deepEqual(parseLine(`${OLD}\t-`), before, "a `-` is the wrapper's 'no id'");
  assert.equal(parseLedger(`${OLD}\n${OLD}\tsess-1\n`).length, 2, "a ledger holding both generations of line reads both");
});

test("#3466: the report ranks callers by points, floors an unread graphql call at one, and counts what was READ", () => {
  const line = ({ caller, command, resource, cost, status = 0, account = "leads" }: { caller: string; command: string; resource: string; cost: string; status?: number; account?: string }) =>
    [NOW, account, resource, cost, status, command, "w6", `node /x/src/${caller} --json`].join("\t");
  const entries = parseLedger([
    line({ caller: "board-snapshot.ts", command: "api graphql", resource: "graphql", cost: "1" }), line({ caller: "board-snapshot.ts", command: "api graphql", resource: "graphql", cost: "1" }),
    line({ caller: "work-gate.ts", command: "pr list", resource: "graphql?", cost: "", status: 1 }), line({ caller: "work-gate.ts", command: "pr list", resource: "graphql?", cost: "" }),
    line({ caller: "work-gate.ts", command: "pr list", resource: "graphql?", cost: "" }), line({ caller: "poll.ts", command: "api repos/a/b", resource: "core", cost: "" }),
    line({ caller: "other.mjs", command: "api graphql", resource: "graphql", cost: "40", status: 0, account: "workers" }), "half a line\twith too few fields", ""].join("\n"));
  assert.equal(entries.length, 7, "the half line is skipped, not guessed at");
  assert.deepEqual(topCallers(entries, { account: "leads" }).map((r) => [r.caller, r.points, r.measured, r.calls, r.failed]), [
    ["work-gate.ts", 3, 0, 3, 1], ["board-snapshot.ts", 2, 2, 2, 0], ["poll.ts", 0, 0, 1, 0]]);
  assert.deepEqual(topCallers(entries, { resource: "graphql" }).map((r) => r.caller), ["other.mjs", "work-gate.ts", "board-snapshot.ts"],
    "`graphql?` is the graphql pool for the report; core is not");
  assert.match(renderReport(entries, { account: "leads" }), /3 pts \(\s*0 read\)\s+3 calls\s+1 failed\s+work-gate\.ts/);
  assert.equal(renderReport([]), "gh ledger: no calls recorded\n", "an empty ledger says so rather than printing an empty table");
});

test("#3590: callerScript names the UNIT behind a preload, and a session's shell for what it is, on lines copied from the ledger", () => {
  const cases: Array<[string, string, string]> = [
    ["--import file:// form", "/usr/bin/node --import file:///home/agent/repos/agent-org/src/lib/crash-exit.ts /home/agent/repos/agent-org/src/work-gate.ts", "work-gate.ts"],
    ["--import= form", "/usr/bin/node --import=./src/lib/crash-exit.ts src/work-tick.ts", "work-tick.ts"],
    ["a shell snapshot", "/usr/bin/zsh -c source /home/agent/.claude/shell-snapshots/snapshot-zsh-1791159858645-879xil.sh 2>/dev/null || true && setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL", SESSION_SHELL],
    ["two preloads, the second named like a script", "/usr/bin/node --import x.mjs --import=y.mjs z.mjs", "z.mjs"],
    ["no preload, the unchanged case", "node /x/src/work-gate.ts --json", "work-gate.ts"],
    ["no script at all", "herdr agent prompt", "herdr"],
  ];
  assert.deepEqual(cases.map(([, caller]) => callerScript(caller)), cases.map(([, , want]) => want), cases.map(([name]) => name).join(" / "));
  assert.equal(new Set(["snapshot-zsh-1-a.sh", "snapshot-zsh-2-b.sh"].map((f) => callerScript(`/usr/bin/zsh -c source /h/.claude/shell-snapshots/${f}`))).size, 1, "two session processes are ONE caller, not a name each");
});
