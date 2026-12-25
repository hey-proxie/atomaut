// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory, temporaryDirectoryForFile } from "./lib/tmp-fixture.ts";
import { parseLedger } from "./gh-ledger/parse-ledger.ts";
import { recordPoolAlarms, sessionAlarms } from "./gh-ledger/pool-alarms.ts";
import { settle } from "./gh-ledger/settle-points.ts";
import type { HostOptions, SpentInput } from "./gh-manager-list-reads.types.ts";

const WRAPPER_TEXT = readFileSync(fileURLToPath(new URL("../plugins/github/wrapper/gh", import.meta.url)), "utf8");
const WRAPPER = (() => {
  const rendered = join(temporaryDirectoryForFile("gh-manager-list-reads-render-"), "gh");
  writeFileSync(rendered, WRAPPER_TEXT.replaceAll(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

const RESET = 1792096579;
const PIN = "2026-10-15T20:01:00Z";
const HEAVY = ["statusCheckRollup", "body", "comments", "reviews", "files", "commits", "timelineItems"];
const SNAPSHOT = "atomaut gate-snapshot-read";

/** The debug head `GH_DEBUG=api` prints for a list: two requests, the last one's counter `used`. */
const debugHead = (used: number) => [
  "* Request at 2026-10-15 20:37:23.410730272 +0100 BST m=+0.077036412",
  "* Request to https://api.github.com/graphql",
  "> POST /graphql HTTP/1.1",
  "< HTTP/2.0 200 OK",
  "< X-Ratelimit-Resource: graphql",
  "< X-Ratelimit-Used: 3",
  `< X-Ratelimit-Reset: ${RESET}`,
  "",
  "{\"data\":{\"viewer\":{\"login\":\"a11ign\"}}}",
  "* Request took 276.596551ms",
  "* Request at 2026-10-15 20:37:23.687753566 +0100 BST m=+0.354059726",
  "* Request to https://api.github.com/graphql",
  "> POST /graphql HTTP/1.1",
  "< HTTP/2.0 200 OK",
  "< X-Ratelimit-Resource: graphql",
  `< X-Ratelimit-Used: ${used}`,
  `< X-Ratelimit-Reset: ${RESET}`,
  "",
  "{\"data\":{\"repository\":{\"pullRequests\":{\"nodes\":[]}}}}",
  "* Request took 1.540438101s",
  "",
].join("\n");

/**
 * A host with a stub `gh-real`, run as one of three callers: a `manager` (a leads workspace in the leads config directory, which `app_role` names
 * `managers`), a `worker` (a worker workspace in the workers' directory), or the `gate` (no workspace: the scheduler's process). The stub logs each
 * call and the `GH_DEBUG` it ran with; under `GH_DEBUG=api` it prints the debug head `used` names to stderr.
 * @param options the caller and the counter the stub's debug head reports
 * @param options.who which caller runs the wrapper
 * @param options.used the pool's counter the debug head reports
 */
const host = ({ who = "manager", used = 54 }: HostOptions = {}) => {
  const root = temporaryDirectory("gh-manager-list-reads-1517-");
  const leads = join(root, "leads");
  const workers = join(root, "workers");
  const config = join(who === "manager" ? leads : workers, "gh");
  mkdirSync(config, { recursive: true });
  writeFileSync(join(config, "hosts.yml"), `github.com:\n    user: ${who === "manager" ? "a11ign-ai-leads" : "a11ign-ai-workers"}\n    oauth_token: not-a-token\n`);
  const calls = join(root, "calls");
  const debug = join(root, "debug");
  writeFileSync(debug, debugHead(used));
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh",
    String.raw`{ printf 'ARGS'; for a in "$@"; do printf '<%s>' "$a"; done; printf '\nGH_DEBUG=%s\n--\n' "$GH_DEBUG"; } >> "${calls}"`,
    `if [ "$GH_DEBUG" = api ]; then cat "${debug}" >&2; fi`,
    String.raw`printf 'LIST\n'`,
    "exit 0", ""].join("\n"), { mode: 0o755 });
  const ledger = join(config, "gh-calls.tsv");
  const environment: Record<string, string> = { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_LEADS_DIR: leads, A11Y_WORKERS_DIR: workers, GH_CONFIG_DIR: config,
    A11Y_GH_READ_CACHE: "off", A11Y_GH_LEDGER: ledger, A11Y_GH_LEDGER_NOW: PIN };
  if (who === "manager") environment.HERDR_WORKSPACE_ID = "w6";
  else if (who === "worker") environment.HERDR_WORKSPACE_ID = "w9";
  const runWith = (extra: Record<string, string>, ...commandArguments: string[]) => {
    const spawned = spawnSync("sh", [WRAPPER, ...commandArguments], { encoding: "utf8", env: { ...environment, ...extra }, input: "", cwd: root });
    return { status: spawned.status, stderr: spawned.stderr, stdout: spawned.stdout };
  };
  return {
    run: (...commandArguments: string[]) => runWith({}, ...commandArguments),
    runWith,
    ledger,
    calls: () => (existsSync(calls) ? readFileSync(calls, "utf8") : ""),
    lines: () => (existsSync(ledger) ? readFileSync(ledger, "utf8").split("\n").filter(Boolean).map((line) => line.split("\t")) : []),
  };
};

const listArguments = (command: "pr" | "issue", ...flags: string[]) => [command, "list", "--repo", "a11ign/agent-org", ...flags];

const assertHeavyFieldRefused = (field: string) => {
  const rig = host();
  const result = rig.run(...listArguments("pr", "--json", `number,${field}`, "--limit", "30"));
  assert.notEqual(result.status, 0, `refused: ${field}`);
  assert.match(result.stderr, new RegExp(`${field}.*${SNAPSHOT} prs`), `the refusal names the field and the reader: ${field}`);
  assert.equal(rig.calls(), "", `the stub must never be reached: ${field}`);
  assert.deepEqual(rig.lines(), [], `a refused call writes no ledger line: ${field}`);
  assert.equal(result.stdout, "");
};

test("(a) a manager's pr list naming a heavy --json field is refused: the snapshot reader is named, no call, no ledger line", () => {
  for (const field of HEAVY) assertHeavyFieldRefused(field);
  const rig = host();
  const eq = rig.run(...listArguments("pr", "--json=number,statusCheckRollup", "--limit", "30"));
  assert.notEqual(eq.status, 0, "the --json=<fields> spelling is read too");
  assert.equal(rig.calls(), "");
});

test("(b) a manager's pr list --json number,title --limit 30 reaches the stub, and its line is priced off the pool's counter", () => {
  const rig = host({ used: 103 });
  writeFileSync(rig.ledger, `${["2026-10-15T20:00:00Z", "a11ign-ai-leads", "graphql", "", "0", "api graphql", "w6", "-", "-", "-", "100", String(RESET)].join("\t")}\n`);
  const result = rig.run(...listArguments("pr", "--json", "number,title", "--limit", "30"));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "LIST\n", "the stdout is the stub's, unchanged");
  assert.equal(result.stderr, "", "the debug head is taken out of the caller's stderr");
  assert.match(rig.calls(), /ARGS<pr><list><--repo><a11ign\/agent-org><--json><number,title><--limit><30>\nGH_DEBUG=api\n/);
  const listing = rig.lines().find((fields) => fields[5].startsWith("pr list"));
  assert.ok(listing, "the list has a line");
  assert.equal(listing[2], "graphql", "priced as graphql, not graphql?");
  assert.equal(listing[10], "103", "the pool's counter after the call");
  assert.equal(listing[11], String(RESET));
  const priced = settle(parseLedger(readFileSync(rig.ledger, "utf8"))).find((event) => event.command === "pr list")!;
  assert.equal(priced.cost, 3, "the counter moved 100 -> 103 across the call (a fixture: the live cost is measured on the PR, not here)");
  assert.equal(priced.settled, "read");
});

test("(b) a manager's allowed list keeps its own GH_DEBUG=api head on stderr, and is priced the same", () => {
  const rig = host({ used: 7 });
  const result = rig.runWith({ GH_DEBUG: "api" }, ...listArguments("pr", "--json", "number,title", "--limit", "30"));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, debugHead(7), "the caller's own head is not taken out of its stderr");
  assert.equal(rig.lines()[0][10], "7");
});

const assertListRefusedBeforeCall = (commandArguments: string[]) => {
  const rig = host();
  const result = rig.run(...commandArguments);
  assert.notEqual(result.status, 0, `refused: ${commandArguments.join(" ")}`);
  assert.match(result.stderr, new RegExp(`refusing '${commandArguments[0]} list' for a manager.*${SNAPSHOT}`), commandArguments.join(" "));
  assert.equal(rig.calls(), "", `no call: ${commandArguments.join(" ")}`);
  assert.deepEqual(rig.lines(), [], `no line: ${commandArguments.join(" ")}`);
};

test("(c) a manager's pr list or issue list with no --limit, or with --limit 51, is refused before any call", () => {
  const refused: string[][] = [
    listArguments("pr", "--json", "number,title"),
    listArguments("pr", "--json", "number,title", "--limit", "51"),
    listArguments("issue", "--json", "number,title"),
    listArguments("issue", "--json", "number,title", "--limit", "51"),
    listArguments("issue", "--json", "number,title", "--limit=100"),
    listArguments("issue", "--json", "number,title", "-L", "0"),
  ];
  for (const commandArguments of refused) assertListRefusedBeforeCall(commandArguments);
  const rig = host();
  const ok = rig.run(...listArguments("issue", "--json", "number,title", "--limit", "50"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.notEqual(rig.calls(), "", "a limit of 50 is allowed");
});

test("(c) a heavy issue list is refused for a manager, and a manager's GH_DEBUG other than api is refused before the call", () => {
  const heavy = host();
  const result = heavy.run(...listArguments("issue", "--json", "number,body", "--limit", "30"));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, new RegExp(`--json body.*${SNAPSHOT}`));
  assert.equal(heavy.calls(), "");

  const debugged = host();
  const debugResult = debugged.runWith({ GH_DEBUG: "http" }, ...listArguments("pr", "--json", "number,title", "--limit", "30"));
  assert.notEqual(debugResult.status, 0);
  assert.match(debugResult.stderr, /refusing 'pr list' with GH_DEBUG=http/);
  assert.equal(debugged.calls(), "", "the stub must never be reached");
  assert.deepEqual(debugged.lines(), [], "a refused call writes no ledger line");
});

const assertUnpricedHeavyListReaches = (who: "worker" | "gate") => {
  const rig = host({ who });
  const result = rig.run(...listArguments("pr", "--json", "number,statusCheckRollup"));
  assert.equal(result.status, 0, `${who} is not refused: ${result.stderr}`);
  assert.equal(result.stdout, "LIST\n", `${who} reaches the stub`);
  assert.match(rig.calls(), /ARGS<pr><list><--repo>.*<--json><number,statusCheckRollup>\nGH_DEBUG=\n/, `${who}: no GH_DEBUG is set for the call`);
  assert.deepEqual(rig.lines().map((fields) => [fields[2], fields[10]]), [["graphql?", "-"]], `${who}: the line is what it was (graphql?, no counter)`);
};

test("(d) the same heavy pr list from a worker's workspace and from the gate's own process reaches the stub, and keeps its unpriced line", () => {
  for (const who of ["worker", "gate"] as const) assertUnpricedHeavyListReaches(who);
});

test("(d) a manager's own issue list with a limit of 30 and the default fields is not priced into a second copy: the stub is reached once", () => {
  const rig = host();
  assert.equal(rig.run(...listArguments("issue", "--json", "number,title", "--limit", "30")).status, 0);
  assert.equal(rig.calls().split("ARGS").length - 1, 1, "one call reached gh-real");
});

const NOW = Date.parse("2026-10-15T20:10:00Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
/**
 * A priced line of one session: the cost the response carried, and the session's id in the session column (nine columns).
 * @param options the call's minutes, cost and session
 * @param options.minutesAgo how many minutes before NOW the call was made
 * @param options.points the cost the response carried
 * @param options.session the session's id, or `-` for a line with none
 */
const spent = ({ minutesAgo, points, session = "s-manager" }: SpentInput) =>
  [at(minutesAgo), "a11ign-ai-leads", "graphql", points, 0, "pr list", "w6", "node /x/src/work-gate.ts", session].join("\t");
/**
 * A priced line by the counter alone: no cost, the pool's counter after the call (twelve columns).
 * @param minutesAgo how many minutes before NOW the call was made
 * @param used the pool's counter after the call
 */
const counted = (minutesAgo: number, used: number) =>
  [at(minutesAgo), "a11ign-ai-leads", "graphql", "", 0, "pr list", "w6", "node /x/src/work-gate.ts", "s-manager", "-", String(used), String(RESET)].join("\t");

test("(e) a session that spends over 500 points in ten minutes is named by the alarm, with its callers, and written once an hour", () => {
  const entries = parseLedger([spent({ minutesAgo: 9, points: 200 }), spent({ minutesAgo: 5, points: 200 }), spent({ minutesAgo: 1, points: 201 })].join("\n"));
  const [alarm] = sessionAlarms(entries, { nowMs: NOW });
  assert.equal(alarm.session, "s-manager");
  assert.equal(alarm.used, 601, "every call in the window: 200 + 200 + 201");

  const directory = temporaryDirectoryForFile("gh-session-alarm-");
  const ledger = join(directory, "gh-calls.tsv");
  writeFileSync(ledger, `${[spent({ minutesAgo: 9, points: 200 }), spent({ minutesAgo: 5, points: 200 }), spent({ minutesAgo: 1, points: 201 })].join("\n")}\n`);
  const lines = recordPoolAlarms(ledger, NOW);
  assert.equal(lines.length, 1, "one line: the session, and no pool (601 points is far under the hour's 70%)");
  assert.match(lines[0], /\tincident\t/);
  assert.match(lines[0], /session s-manager spent 601 points in the ten minutes ending/);
  assert.equal(recordPoolAlarms(ledger, NOW + 5 * 60_000).length, 0, "not again within the hour, one per session");
});

test("(e) a session at 500 points or under in any ten minutes is named by nothing", () => {
  const exactly = parseLedger([spent({ minutesAgo: 9, points: 250 }), spent({ minutesAgo: 1, points: 250 })].join("\n"));
  assert.deepEqual(sessionAlarms(exactly, { nowMs: NOW }), [], "500 is not over 500");
  const under = parseLedger([spent({ minutesAgo: 9, points: 200 }), spent({ minutesAgo: 1, points: 200 })].join("\n"));
  assert.deepEqual(sessionAlarms(under, { nowMs: NOW }), []);
  const spread = parseLedger([spent({ minutesAgo: 21, points: 300 }), spent({ minutesAgo: 9, points: 300 })].join("\n"));
  assert.deepEqual(sessionAlarms(spread, { nowMs: NOW }), [], "600 in twelve minutes is not in any ten");
  const unnamed = parseLedger([spent({ minutesAgo: 9, points: 400, session: "-" }), spent({ minutesAgo: 1, points: 400, session: "-" })].join("\n"));
  assert.deepEqual(sessionAlarms(unnamed, { nowMs: NOW }), [], "a line with no session is no session");
  const directory = temporaryDirectoryForFile("gh-session-alarm-under-");
  const ledger = join(directory, "gh-calls.tsv");
  writeFileSync(ledger, `${[spent({ minutesAgo: 9, points: 250 }), spent({ minutesAgo: 1, points: 250 })].join("\n")}\n`);
  assert.deepEqual(recordPoolAlarms(ledger, NOW), [], "a ledger of 500 or fewer points in a window writes no alarm");
});

test("(e) a session priced by the counter alone is counted at its movement, and another session's points are its own", () => {
  const entries = parseLedger([counted(20, 1000), counted(9, 1200), counted(2, 1600), spent({ minutesAgo: 2, points: 300, session: "s-other" })].join("\n"));
  const alarms = sessionAlarms(entries, { nowMs: NOW });
  assert.deepEqual(alarms.map((a) => [a.session, a.used]), [["s-manager", 600]], "600 for the session that moved the counter; the other session's 300 is under 500 and names nothing");
});
