// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here, against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.

/**
 * The half that reads the ledger starts no program and is in `gh-call-ledger.test.ts`.
 * The ledger keeps the first 160 characters of a caller's command line, so the test calls its script by a short path.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callerScript } from "../../gh-ledger/top-callers.ts";
import { parseLedger, parseLine } from "../../gh-ledger/parse-ledger.ts";
import { renderedWrapper, runSh } from "../gh-wrapper/gh-wrapper-run.test.support.ts";
import type { Host, HostScenario, LedgerFill } from "./gh-call-ledger.types.ts";

/** A status nothing else here returns, so a failure carrying it can only have come from the stub. */
const STUB_EXIT = 7;
const NOW = "2026-10-04T14:00:00Z";
const WORKERS = "a11ign-ai-workers";
const COST = 3;
const GRAPHQL_BODY = `{"data":{"viewer":{"login":"x"}},"rateLimit":{"remaining":4990,"cost":${COST},"resetAt":"2026-10-04T15:00:00Z"}}`;

/** NOT rendered through `host-units.ts`, which needs the project's git history, and the acceptance job that runs this file has none. */
const WRAPPER = renderedWrapper("gh-ledger-render-");

/**
 * A stub `gh-real`: prints a fixed body and a fixed stderr line, echoes its arguments and stdin, and exits as told. `STUB_BODY`
 * is what stdout carries for a graphql call, so a test chooses whether the response names a cost.
 * (agent-org#1395) It answers `-i` as `gh` does: a status line and the pool's headers (`STUB_USED`, `STUB_RESET`, `STUB_RESOURCE`) and a blank line before the body.
 * The `-i` the WRAPPER adds is not an argument the caller made, so the echoed line names the call as the caller made it; a test of its own pins that `-i` arrives.
 * The wrapper is run, not read, with its exec and its clock injected through the environment. The read cache is off here,
 * since this file pins the ledger and a cached read repeats stdout but not the stderr of the call that filled it.
 * `direct` runs the stub without the wrapper, which the wrapper must be indistinguishable from.
 */
const host = () => {
  const root = mkdtempSync(join(tmpdir(), "gh-ledger-3466-"));
  const config = join(root, "cfg");
  mkdirSync(config);
  writeFileSync(join(config, "hosts.yml"), `github.com:\n    user: ${WORKERS}\n    oauth_token: not-a-token\n`);
  const stub = join(root, "gh-real");
  writeFileSync(stub, [
    "#!/bin/sh",
    `echo "$$" > "${root}/stub.pid"`,
    `[ -n "$STUB_SLEEP" ] && sleep "$STUB_SLEEP"`,
    `case " $* " in *" -i "*) [ -n "$STUB_USED" ] && printf 'HTTP/2.0 200 OK\\r\\nX-Ratelimit-Resource: %s\\r\\nX-Ratelimit-Used: %s\\r\\nX-Ratelimit-Reset: %s\\r\\n\\r\\n' "\${STUB_RESOURCE:-graphql}" "$STUB_USED" "\${STUB_RESET:-1791925000}" ;; esac`,
    String.raw`printf 'args=%s\n' "$(printf '%s' "$*" | sed 's/^api graphql -i\( \|$\)/api graphql\1/')"`,
    `[ "$1 $2" = "api graphql" ] && printf '%s' "$STUB_BODY"`,
    String.raw`[ -n "$STUB_STDIN" ] && printf 'stdin=%s\n' "$(cat)"`,
    `echo "stderr-line" >&2`,
    `exit \${STUB_STATUS:-0}`, ""].join("\n"), { mode: 0o755 });
  const ledger = join(config, "gh-calls.tsv");
  const environment = (extra: Record<string, string> = {}) => ({ PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: config,
    A11Y_GH_LEDGER_NOW: NOW, A11Y_GH_READ_CACHE: "off", STUB_BODY: GRAPHQL_BODY, ...extra });
  const run = (extra: Record<string, string>, ...arguments_: string[]) => runSh([WRAPPER, ...arguments_], { env: environment(extra) });
  const direct = (extra: Record<string, string>, ...arguments_: string[]) => runSh([stub, ...arguments_], { env: environment(extra) });
  const lines = () => (existsSync(ledger) ? readFileSync(ledger, "utf8").split("\n").filter(Boolean) : []);
  return { root, cfg: config, ledger, env: environment, run, direct, lines };
};

const withHost = async (run: HostScenario) => {
  const sandbox = host();
  try {
    await run(sandbox);
  } finally {
    rmSync(sandbox.root, { recursive: true, force: true });
  }
};

const assertLedgerLeavesOutputAlone = async (sandbox: Host, extra: Record<string, string>, arguments_: string[]) => {
  const [bare, on, off] = await Promise.all([sandbox.direct(extra, ...arguments_), sandbox.run(extra, ...arguments_), sandbox.run({ ...extra, A11Y_GH_LEDGER: "off" }, ...arguments_)]);
  assert.equal(bare.stderr, "stderr-line\n", "POSITIVE CONTROL: the stub wrote on both streams");
  assert.deepEqual(on, bare, `ledger on: ${arguments_.join(" ")}`);
  assert.deepEqual(off, bare, `ledger off: ${arguments_.join(" ")}`);
};

test("#3466: a `gh api graphql` call appends ONE line naming account, resource, cost, status and the CALLER", () => {
  return withHost(async (sandbox) => {
    writeFileSync(join(sandbox.root, "fake-caller.sh"), `#!/bin/sh\nsh "${WRAPPER}" api graphql -f query='{rateLimit{cost}}'\n`);
    const result = await runSh(["fake-caller.sh"], { cwd: sandbox.root, env: sandbox.env({ HERDR_WORKSPACE_ID: "w3" }) });
    assert.equal(result.stdout, `args=api graphql -f query={rateLimit{cost}}\n${GRAPHQL_BODY}`, "POSITIVE CONTROL: the stub ran and its output came through");
    assert.equal(sandbox.lines().length, 1, "one call, one line");
    const entry = parseLine(sandbox.lines()[0]);
    assert.ok(entry, "the line is one the reader parses");
    assert.deepEqual({ ...entry, caller: callerScript(entry.caller) }, {
      time: NOW, account: WORKERS, resource: "graphql", cost: COST, status: 0, command: "api graphql", workspace: "w3",
      caller: "fake-caller.sh", cache: "-" });
  });
});

test("#3589: the line carries the session id of the session that made the call as its 9th field, Claude's first, then Codex's, and `-` (read as no id) when there is none", () => {
  return withHost(async (sandbox) => {
    const CLAUDE = "593792d3-21f4-4deb-baa9-12403b79ecfe";
    const CODEX = "01a109e5-898a-7183-9545-94bb9ea0c2b3";
    await sandbox.run({ CLAUDE_CODE_SESSION_ID: CLAUDE }, "pr", "list");
    await sandbox.run({ CODEX_THREAD_ID: CODEX }, "pr", "list");
    await sandbox.run({ CLAUDE_CODE_SESSION_ID: CLAUDE, CODEX_THREAD_ID: CODEX }, "pr", "list");
    await sandbox.run({}, "pr", "list");
    await sandbox.run({ CLAUDE_CODE_SESSION_ID: "a b\tc;$(x)" }, "pr", "list");
    const raw = sandbox.lines();
    assert.equal(raw.length, 5, "POSITIVE CONTROL: every call wrote a line");
    assert.ok(raw.every((line) => line.split("\t").length === 12), "twelve fields on every line (the 10th is the read cache's verdict, agent-org#742; a `pr list` is a read it looked at; the 11th and 12th the pool's counter, agent-org#1395), so a hostile id cannot add or remove one");
    assert.deepEqual(raw.map((line) => line.split("\t", 9)[8]), [CLAUDE, CODEX, CLAUDE, "-", "abcx"], "the id is the 9th field, before the cache verdict; only [A-Za-z0-9-] survive (`a b<tab>c;$(x)` leaves `abcx`)");
    assert.deepEqual(sandbox.lines().map((line) => parseLine(line)?.sessionId), [CLAUDE, CODEX, CLAUDE, undefined, "abcx"], "the reader reads it, and a `-` is no id");
  });
});

test("#3466: the cost is the response's, SUMMED over pages, and absent when the query never asked for it", () => {
  return withHost(async (sandbox) => {
    await sandbox.run({ STUB_BODY: `${GRAPHQL_BODY}${GRAPHQL_BODY}` }, "api", "graphql", "--paginate");
    await sandbox.run({ STUB_BODY: '{"data":{"cost":99}}' }, "api", "graphql");
    assert.deepEqual(sandbox.lines().map((line) => parseLine(line)?.cost), [COST * 2, null],
      "two pages sum; a body whose only `cost` is DATA (not under rateLimit) is no reading");
  });
});

test("#3466: the pool is read off the command where gh says it, and MARKED inferred where it does not", () => {
  return withHost(async (sandbox) => {
    for (const arguments_ of [["api", "repos/a/b/pulls"], ["pr", "list"], ["issue", "view", "1"], ["run", "list"]]) await sandbox.run({}, ...arguments_);
    assert.deepEqual(sandbox.lines().map((line) => { const entry = parseLine(line); return [entry?.command, entry?.resource, entry?.cost]; }), [
      ["api repos/a/b/pulls", "core", null], ["pr list", "graphql?", null], ["issue view", "graphql?", null], ["run list", "other", null]]);
  });
});

/**
 * What the stub received, which the echoed line does not say: the wrapper's `-i` is taken off it there.
 *
 * @param sandbox the host the stub and the ledger live in
 * @param extra the environment variables for this run
 * @param arguments_ the gh arguments, as the caller gives them
 */
const received = async (sandbox: Host, extra: Record<string, string>, ...arguments_: string[]) => {
  writeFileSync(join(sandbox.root, "argv.txt"), "");
  const spy = join(sandbox.root, "spy");
  writeFileSync(spy, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${join(sandbox.root, "argv.txt")}"\nexec sh "${join(sandbox.root, "gh-real")}" "$@"\n`, { mode: 0o755 });
  const result = await runSh([WRAPPER, ...arguments_], { env: { ...sandbox.env(extra), A11Y_GH_REAL: spy } });
  return { ...result, argv: readFileSync(join(sandbox.root, "argv.txt"), "utf8").trim() };
};

test("agent-org#1395: an `api graphql` call is asked with `-i`, its head is read into the 11th and 12th fields and taken OUT of what the caller reads", () => {
  return withHost(async (sandbox) => {
    const extra = { STUB_USED: "412", STUB_RESET: "1791925000", STUB_BODY: '{"data":{"viewer":{"login":"x"}}}' };
    const result = await received(sandbox, extra, "api", "graphql", "-f", "query=x");
    assert.equal(result.argv, "api graphql -i -f query=x", "POSITIVE CONTROL: the stub was ASKED for the head, or nothing below was read from one");
    assert.equal(result.stdout, 'args=api graphql -f query=x\n{"data":{"viewer":{"login":"x"}}}', "the caller reads the body alone, byte for byte what a call without -i printed");
    assert.equal(result.stderr, "stderr-line\n");
    const entry = parseLine(sandbox.lines()[0]);
    assert.deepEqual({ used: entry?.used, reset: entry?.reset, cost: entry?.cost }, { used: 412, reset: 1791925000, cost: null }, "the pool's counter, and no cost: the query never asked");
    assert.equal(sandbox.lines()[0].split("\t").length, 12);
  });
});

test("agent-org#1395: `-i` is NOT added where it would change the call, and a head that is not there leaves the output alone", () => {
  return withHost(async (sandbox) => {
    const extra = { STUB_USED: "7", STUB_BODY: "{}" };
    const paginated = await received(sandbox, extra, "api", "graphql", "--paginate", "-f", "query=x");
    assert.equal(paginated.argv, "api graphql --paginate -f query=x", "--paginate prints one head per page");
    const silent = await received(sandbox, extra, "api", "graphql", "--silent", "-f", "query=x");
    assert.equal(silent.argv, "api graphql --silent -f query=x", "--silent prints nothing to read a head from");
    const ownHead = await received(sandbox, extra, "api", "graphql", "-i", "-f", "query=x");
    assert.equal(ownHead.argv, "api graphql -i -f query=x", "the caller's own -i is not doubled");
    const prList = await received(sandbox, extra, "pr", "list");
    assert.equal(prList.argv, "pr list", "only `api graphql`: another command's response is gh's own to shape");
    const own = await sandbox.run(extra, "api", "graphql", "-i");
    assert.match(own.stdout, /^HTTP\/2\.0 200 OK\r\n/, "a head the CALLER asked for is theirs and stays in what they read");
    assert.equal(parseLine(sandbox.lines().at(-1) ?? "")?.used, undefined, "and is not read into the ledger either: the wrapper did not ask for it");
    const headless = await sandbox.run({ STUB_BODY: "{}" }, "api", "graphql");
    assert.equal(headless.stdout, "args=api graphql\n{}", "no status line, so the copy is written back as it was");
    assert.equal(parseLine(sandbox.lines().at(-1) ?? "")?.used, undefined);
    const core = await sandbox.run({ ...extra, STUB_RESOURCE: "core" }, "api", "graphql");
    assert.equal(core.stdout, "args=api graphql\n{}", "the head is still taken out");
    assert.equal(parseLine(sandbox.lines().at(-1) ?? "")?.used, undefined, "a counter of another pool is another pool's");
  });
});

test("#3466: a FAILED call still appends, with its exit status", () => {
  return withHost(async (sandbox) => {
    const result = await sandbox.run({ STUB_STATUS: String(STUB_EXIT) }, "api", "graphql");
    assert.equal(result.status, STUB_EXIT, "POSITIVE CONTROL: the failure is the stub's, passed through");
    assert.equal(parseLine(sandbox.lines()[0] ?? "")?.status, STUB_EXIT);
  });
});

test("#3466: the file is TRIMMED at its bound, keeping the newest whole lines", () => {
  return withHost(async (sandbox) => {
    const max = 2000;
    const CALLS = 30;
    const at = (i: number) => `2026-10-04T14:00:${String(i).padStart(2, "0")}Z`;
    await fillLedger(sandbox, { calls: CALLS - 1, at });
    await sandbox.run({ A11Y_GH_LEDGER_MAX_BYTES: String(max), A11Y_GH_LEDGER_NOW: at(CALLS - 1) }, "pr", "list");
    const text = readFileSync(sandbox.ledger, "utf8");
    assert.ok(text.length <= max, `the file stays within its bound (${text.length} <= ${max})`);
    const entries = parseLedger(text);
    assert.equal(entries.length, text.split("\n").filter(Boolean).length, "every line left is a whole line the reader parses");
    assert.ok(entries.length > 1 && entries.length < CALLS, "POSITIVE CONTROL: it was trimmed, and not to nothing");
    assert.equal(entries.at(-1)?.time, at(CALLS - 1), "the NEWEST call survives");
  });
});

/**
 * A ledger of `calls` lines, each a copy of the one line a real call wrote, at its own time.
 * @param sandbox the host whose ledger is filled
 * @param filled how it is filled
 * @param filled.calls how many lines it gets
 * @param filled.at the time of each line
 */
async function fillLedger(sandbox: Host, { calls, at }: LedgerFill): Promise<void> {
  await sandbox.run({ A11Y_GH_LEDGER_NOW: at(0) }, "pr", "list");
  const [real] = sandbox.lines();
  writeFileSync(sandbox.ledger, Array.from({ length: calls }, (_, i) => `${real!.split(at(0)).join(at(i))}\n`).join(""));
}

test("#3466: output and exit status are BYTE-IDENTICAL with the ledger, without it, and with no wrapper at all", () => {
  return withHost(async (sandbox) => {
    const cases: Array<[Record<string, string>, string[]]> = [
      [{}, ["api", "graphql", "-f", "query=x"]],
      [{ STUB_STATUS: String(STUB_EXIT) }, ["api", "graphql"]],
      [{ STUB_STATUS: "1" }, ["pr", "view", "9", "--json", "title"]],
      [{}, ["api", "repos/a/b", "--jq", ".name"]],
    ];
    await Promise.all(cases.map(([extra, arguments_]) => assertLedgerLeavesOutputAlone(sandbox, extra, arguments_)));
    assert.equal(sandbox.lines().length, cases.length, "the ledger-on runs wrote one line each, and the `off` runs none");
  });
});

test("#3466: stdin reaches gh-real, as it did when the wrapper exec'd it", () => {
  return withHost(async (sandbox) => {
    const result = await runSh([WRAPPER, "api", "graphql", "--input", "-"], { env: sandbox.env({ STUB_STDIN: "1" }), input: "piped-body" });
    assert.match(result.stdout, /stdin=piped-body/);
  });
});

test("a script that ends without reading its stdin still gives its exit status, and the broken pipe is no failure", async () => {
  const largerThanAPipe = "x".repeat(4 * 1024 * 1024);
  assert.deepEqual(await runSh(["-c", "echo done; exit 7"], { env: process.env, input: largerThanAPipe }), { status: 7, stdout: "done\n", stderr: "" });
});

test("#3466: a ledger that CANNOT be written never fails or alters the call", () => {
  return withHost(async (sandbox) => {
    const bare = await sandbox.direct({}, "api", "graphql");
    for (const ledger of [join(sandbox.root, "no", "such", "dir", "gh-calls.tsv"), sandbox.root]) {
      assert.deepEqual(await sandbox.run({ A11Y_GH_LEDGER: ledger }, "api", "graphql"), bare, `ledger at ${ledger}`);
    }
    const failing = await sandbox.run({ A11Y_GH_LEDGER: sandbox.root, STUB_STATUS: String(STUB_EXIT) }, "api", "graphql");
    assert.equal(failing.status, STUB_EXIT, "and the call's OWN failure is still the status, not the ledger's");
  });
});

test("#3466: a signal to the wrapper reaches gh-real (the wrapper no longer exec's it)", () => withHost(async (sandbox) => {
    const child = spawn("sh", [WRAPPER, "api", "graphql"], { env: sandbox.env({ STUB_SLEEP: "30" }), stdio: ["ignore", "pipe", "pipe"] });
    const pidFile = join(sandbox.root, "stub.pid");
    for (let i = 0; i < 100 && !existsSync(pidFile); i += 1) await new Promise((ok) => setTimeout(ok, 50));
    assert.ok(existsSync(pidFile), "POSITIVE CONTROL: the stub started");
    const stubPid = Number(readFileSync(pidFile, "utf8"));
    child.kill("SIGTERM");
    await new Promise((ok) => child.on("exit", ok));
    await new Promise((ok) => setTimeout(ok, 200));
    assert.throws(() => process.kill(stubPid, 0), { code: "ESRCH" }, "the stub was ended with the wrapper, not left running");
  }));

