// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here, against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.

/**
 * The wrapper is started once per question, by a driver shell per step (`shell-batch.test.support.ts`): this process starts the driver, not each run.
 * The ledger keeps the first 160 characters of a caller's command line, so the test calls its script by a short path.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { callerScript } from "../gh-ledger/top-callers.ts";
import { parseLedger, parseLine } from "../gh-ledger/parse-ledger.ts";
import { tmpDirForFile } from "../lib/tmp-fixture.ts";
import { runInOrder, type Call, type Ran } from "./shell-batch.test.support.ts";

/** A status nothing else here returns, so a failure carrying it can only have come from the stub. */
const STUB_EXIT = 7;
const NOW = "2026-10-04T14:00:00Z";
const WORKERS = "a11ign-ai-workers";
const COST = 3;
const GRAPHQL_BODY = `{"data":{"viewer":{"login":"x"}},"rateLimit":{"remaining":4990,"cost":${COST},"resetAt":"2026-10-04T15:00:00Z"}}`;

/**
 * The wrapper's own text, its `@@name@@` placeholders filled with paths nothing here uses: every one is overridden by an environment variable
 * (`A11Y_GH_REAL`, `GH_CONFIG_DIR`) in every call below. It is NOT rendered through `host-units.ts`, which needs the project's git history, and
 * the acceptance job that runs this file has none.
 */
const WRAPPER = (() => {
  const text = readFileSync(fileURLToPath(new URL("../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
  const rendered = join(tmpDirForFile("gh-ledger-render-"), "gh");
  writeFileSync(rendered, text.replace(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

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
  const cfg = join(root, "cfg");
  mkdirSync(cfg);
  writeFileSync(join(cfg, "hosts.yml"), `github.com:\n    user: ${WORKERS}\n    oauth_token: not-a-token\n`);
  const stub = join(root, "gh-real");
  writeFileSync(stub, [
    "#!/bin/sh",
    `echo "$$" > "${root}/stub.pid"`,
    `[ -n "$STUB_SLEEP" ] && sleep "$STUB_SLEEP"`,
    `case " $* " in *" -i "*) [ -n "$STUB_USED" ] && printf 'HTTP/2.0 200 OK\\r\\nX-Ratelimit-Resource: %s\\r\\nX-Ratelimit-Used: %s\\r\\nX-Ratelimit-Reset: %s\\r\\n\\r\\n' "\${STUB_RESOURCE:-graphql}" "$STUB_USED" "\${STUB_RESET:-1791925000}" ;; esac`,
    `printf 'args=%s\\n' "$(printf '%s' "$*" | sed 's/^api graphql -i\\( \\|$\\)/api graphql\\1/')"`,
    `[ "$1 $2" = "api graphql" ] && printf '%s' "$STUB_BODY"`,
    `[ -n "$STUB_STDIN" ] && printf 'stdin=%s\\n' "$(cat)"`,
    `echo "stderr-line" >&2`,
    `exit \${STUB_STATUS:-0}`, ""].join("\n"), { mode: 0o755 });
  const ledger = join(cfg, "gh-calls.tsv");
  const env = (extra: Record<string, string> = {}) => ({ PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: cfg,
    A11Y_GH_LEDGER_NOW: NOW, A11Y_GH_READ_CACHE: "off", STUB_BODY: GRAPHQL_BODY, ...extra });
  const step = (extra: Record<string, string>, ...args: string[]): Call => ({ argv: ["sh", WRAPPER, ...args], cwd: process.cwd(), env: env(extra) });
  const directly = (extra: Record<string, string>, ...args: string[]): Call => ({ argv: ["sh", stub, ...args], cwd: process.cwd(), env: env(extra) });
  const run = (extra: Record<string, string>, ...args: string[]) => runInOrder([step(extra, ...args)])[0]!;
  const lines = () => (existsSync(ledger) ? readFileSync(ledger, "utf8").split("\n").filter(Boolean) : []);
  return { root, cfg, ledger, env, step, directly, run, lines };
};

const withHost = (run: (sandbox: ReturnType<typeof host>) => void) => {
  const sandbox = host();
  try {
    run(sandbox);
  } finally {
    rmSync(sandbox.root, { recursive: true, force: true });
  }
};

type Host = ReturnType<typeof host>;

/** Every one of `cases` on `sandbox` in one driver: no wrapper, the wrapper with its ledger, and the wrapper with it off, in that order. */
function assertLedgerLeavesOutputAlone(sandbox: Host, cases: Array<[Record<string, string>, string[]]>): void {
  const ran = runInOrder(cases.flatMap(([extra, args]) => [sandbox.directly(extra, ...args), sandbox.step(extra, ...args), sandbox.step({ ...extra, A11Y_GH_LEDGER: "off" }, ...args)]));
  cases.forEach(([, args], index) => {
    const [bare, on, off] = ran.slice(index * 3, index * 3 + 3) as [Ran, Ran, Ran];
    assert.equal(bare.stderr, "stderr-line\n", "POSITIVE CONTROL: the stub wrote on both streams");
    assert.deepEqual(on, bare, `ledger on: ${args.join(" ")}`);
    assert.deepEqual(off, bare, `ledger off: ${args.join(" ")}`);
  });
}

const withHostAsync = (run: (sandbox: ReturnType<typeof host>) => Promise<void>) => {
  const sandbox = host();
  return run(sandbox).finally(() => {
    rmSync(sandbox.root, { recursive: true, force: true });
  });
};

test("#3466: a `gh api graphql` call appends ONE line naming account, resource, cost, status and the CALLER", () => {
  withHost((sandbox) => {
    writeFileSync(join(sandbox.root, "fake-caller.sh"), `#!/bin/sh\nsh "${WRAPPER}" api graphql -f query='{rateLimit{cost}}'\n`);
    const result = spawnSync("sh", ["fake-caller.sh"], { cwd: sandbox.root, encoding: "utf8", env: sandbox.env({ HERDR_WORKSPACE_ID: "w3" }) });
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
  withHost((sandbox) => {
    const CLAUDE = "593792d3-21f4-4deb-baa9-12403b79ecfe";
    const CODEX = "01a109e5-898a-7183-9545-94bb9ea0c2b3";
    const ids: Record<string, string>[] = [{ CLAUDE_CODE_SESSION_ID: CLAUDE }, { CODEX_THREAD_ID: CODEX }, { CLAUDE_CODE_SESSION_ID: CLAUDE, CODEX_THREAD_ID: CODEX }, {},
      { CLAUDE_CODE_SESSION_ID: "a b\tc;$(x)" }];
    runInOrder(ids.map((extra) => sandbox.step(extra, "pr", "list")));
    const raw = sandbox.lines();
    assert.equal(raw.length, 5, "POSITIVE CONTROL: every call wrote a line");
    assert.ok(raw.every((line) => line.split("\t").length === 12), "twelve fields on every line (the 10th is the read cache's verdict, agent-org#742; a `pr list` is a read it looked at; the 11th and 12th the pool's counter, agent-org#1395), so a hostile id cannot add or remove one");
    assert.deepEqual(raw.map((line) => line.split("\t")[8]), [CLAUDE, CODEX, CLAUDE, "-", "abcx"], "the id is the 9th field, before the cache verdict; only [A-Za-z0-9-] survive (`a b<tab>c;$(x)` leaves `abcx`)");
    assert.deepEqual(sandbox.lines().map((line) => parseLine(line)?.sessionId), [CLAUDE, CODEX, CLAUDE, undefined, "abcx"], "the reader reads it, and a `-` is no id");
  });
});

test("#3466: the cost is the response's, SUMMED over pages, and absent when the query never asked for it", () => {
  withHost((sandbox) => {
    runInOrder([sandbox.step({ STUB_BODY: `${GRAPHQL_BODY}${GRAPHQL_BODY}` }, "api", "graphql", "--paginate"), sandbox.step({ STUB_BODY: '{"data":{"cost":99}}' }, "api", "graphql")]);
    assert.deepEqual(sandbox.lines().map((line) => parseLine(line)?.cost), [COST * 2, null],
      "two pages sum; a body whose only `cost` is DATA (not under rateLimit) is no reading");
  });
});

test("#3466: the pool is read off the command where gh says it, and MARKED inferred where it does not", () => {
  withHost((sandbox) => {
    runInOrder([["api", "repos/a/b/pulls"], ["pr", "list"], ["issue", "view", "1"], ["run", "list"]].map((args) => sandbox.step({}, ...args)));
    assert.deepEqual(sandbox.lines().map((line) => { const e = parseLine(line); return [e?.command, e?.resource, e?.cost]; }), [
      ["api repos/a/b/pulls", "core", null], ["pr list", "graphql?", null], ["issue view", "graphql?", null], ["run list", "other", null]]);
  });
});

/**
 * Calls through a spy that keeps what the stub received, which the echoed line does not say: the wrapper's `-i` is taken off it there.
 *
 * @param sandbox the host the stub and the ledger live in
 * @param extra the environment variables for these runs
 * @param calls the gh arguments of each run, as the caller gives them
 */
function received(sandbox: Host, extra: Record<string, string>, calls: string[][]) {
  const spy = join(sandbox.root, "spy");
  writeFileSync(spy, `#!/bin/sh\nprintf '%s\\n' "$*" >> "$SPY_ARGV"\nexec sh "${join(sandbox.root, "gh-real")}" "$@"\n`, { mode: 0o755 });
  const argvOf = (i: number) => join(sandbox.root, `argv-${i}.txt`);
  const ran = runInOrder(calls.map((args, i) => sandbox.step({ ...extra, A11Y_GH_REAL: spy, SPY_ARGV: argvOf(i) }, ...args)));
  return ran.map((result, i) => ({ ...result, argv: readFileSync(argvOf(i), "utf8").trim() }));
}

test("agent-org#1395: an `api graphql` call is asked with `-i`, its head is read into the 11th and 12th fields and taken OUT of what the caller reads", () => {
  withHost((sandbox) => {
    const extra = { STUB_USED: "412", STUB_RESET: "1791925000", STUB_BODY: '{"data":{"viewer":{"login":"x"}}}' };
    const [result] = received(sandbox, extra, [["api", "graphql", "-f", "query=x"]]) as [Ran & { argv: string }];
    assert.equal(result.argv, "api graphql -i -f query=x", "POSITIVE CONTROL: the stub was ASKED for the head, or nothing below was read from one");
    assert.equal(result.stdout, 'args=api graphql -f query=x\n{"data":{"viewer":{"login":"x"}}}', "the caller reads the body alone, byte for byte what a call without -i printed");
    assert.equal(result.stderr, "stderr-line\n");
    const entry = parseLine(sandbox.lines()[0]);
    assert.deepEqual({ used: entry?.used, reset: entry?.reset, cost: entry?.cost }, { used: 412, reset: 1791925000, cost: null }, "the pool's counter, and no cost: the query never asked");
    assert.equal(sandbox.lines()[0].split("\t").length, 12);
  });
});

test("agent-org#1395: `-i` is NOT added where it would change the call, and a head that is not there leaves the output alone", () => {
  withHost((sandbox) => {
    const extra = { STUB_USED: "7", STUB_BODY: "{}" };
    const asked = received(sandbox, extra, [["api", "graphql", "--paginate", "-f", "query=x"], ["api", "graphql", "--silent", "-f", "query=x"], ["api", "graphql", "-i", "-f", "query=x"], ["pr", "list"]]);
    assert.equal(asked[0]!.argv, "api graphql --paginate -f query=x", "--paginate prints one head per page");
    assert.equal(asked[1]!.argv, "api graphql --silent -f query=x", "--silent prints nothing to read a head from");
    assert.equal(asked[2]!.argv, "api graphql -i -f query=x", "the caller's own -i is not doubled");
    assert.equal(asked[3]!.argv, "pr list", "only `api graphql`: another command's response is gh's own to shape");
    assertHeadsLeftAlone(sandbox, extra);
  });
});

/** The three runs on `sandbox` (with `extra` in two) whose head is the caller's, is missing, or is another pool's, each judged by its own ledger line. */
function assertHeadsLeftAlone(sandbox: Host, extra: Record<string, string>): void {
  const before = sandbox.lines().length;
  const [own, headless, core] = runInOrder([sandbox.step(extra, "api", "graphql", "-i"), sandbox.step({ STUB_BODY: "{}" }, "api", "graphql"),
    sandbox.step({ ...extra, STUB_RESOURCE: "core" }, "api", "graphql")]) as [Ran, Ran, Ran];
  const [ownLine, headlessLine, coreLine] = sandbox.lines().slice(before).map((line) => parseLine(line));
  assert.match(own.stdout, /^HTTP\/2\.0 200 OK\r\n/, "a head the CALLER asked for is theirs and stays in what they read");
  assert.equal(ownLine?.used, undefined, "and is not read into the ledger either: the wrapper did not ask for it");
  assert.equal(headless.stdout, "args=api graphql\n{}", "no status line, so the copy is written back as it was");
  assert.equal(headlessLine?.used, undefined);
  assert.equal(core.stdout, "args=api graphql\n{}", "the head is still taken out");
  assert.equal(coreLine?.used, undefined, "a counter of another pool is another pool's");
}

test("#3466: a FAILED call still appends, with its exit status", () => {
  withHost((sandbox) => {
    const result = sandbox.run({ STUB_STATUS: String(STUB_EXIT) }, "api", "graphql");
    assert.equal(result.status, STUB_EXIT, "POSITIVE CONTROL: the failure is the stub's, passed through");
    assert.equal(parseLine(sandbox.lines()[0] ?? "")?.status, STUB_EXIT);
  });
});

test("#3466: the file is TRIMMED at its bound, keeping the newest whole lines", () => {
  withHost((sandbox) => {
    const max = 600;
    const CALLS = 30;
    const at = (i: number) => ({ A11Y_GH_LEDGER_MAX_BYTES: String(max), A11Y_GH_LEDGER_NOW: `2026-10-04T14:00:${String(i).padStart(2, "0")}Z` });
    runInOrder(Array.from({ length: CALLS }, (_, i) => sandbox.step(at(i), "pr", "list")));
    const text = readFileSync(sandbox.ledger, "utf8");
    assert.ok(text.length <= max, `the file stays within its bound (${text.length} <= ${max})`);
    const entries = parseLedger(text);
    assert.equal(entries.length, text.split("\n").filter(Boolean).length, "every line left is a whole line the reader parses");
    assert.ok(entries.length > 1 && entries.length < CALLS, "POSITIVE CONTROL: it was trimmed, and not to nothing");
    assert.equal(entries[entries.length - 1].time, "2026-10-04T14:00:29Z", "the NEWEST call survives");
  });
});

test("#3466: output and exit status are BYTE-IDENTICAL with the ledger, without it, and with no wrapper at all", () => {
  withHost((sandbox) => {
    const cases: Array<[Record<string, string>, string[]]> = [
      [{}, ["api", "graphql", "-f", "query=x"]],
      [{ STUB_STATUS: String(STUB_EXIT) }, ["api", "graphql"]],
      [{ STUB_STATUS: "1" }, ["pr", "view", "9", "--json", "title"]],
      [{}, ["api", "repos/a/b", "--jq", ".name"]],
    ];
    assertLedgerLeavesOutputAlone(sandbox, cases);
    assert.equal(sandbox.lines().length, cases.length, "the ledger-on runs wrote one line each, and the `off` runs none");
  });
});

test("#3466: stdin reaches gh-real, as it did when the wrapper exec'd it", () => {
  withHost((sandbox) => {
    const [result] = runInOrder([{ ...sandbox.step({ STUB_STDIN: "1" }, "api", "graphql", "--input", "-"), input: "piped-body" }]) as [Ran];
    assert.match(result.stdout, /stdin=piped-body/);
  });
});

test("#3466: a ledger that CANNOT be written never fails or alters the call", () => {
  withHost((sandbox) => {
    const unwritable = [join(sandbox.root, "no", "such", "dir", "gh-calls.tsv"), sandbox.root];
    const [bare, ...ran] = runInOrder([sandbox.directly({}, "api", "graphql"), ...unwritable.map((ledger) => sandbox.step({ A11Y_GH_LEDGER: ledger }, "api", "graphql")),
      sandbox.step({ A11Y_GH_LEDGER: sandbox.root, STUB_STATUS: String(STUB_EXIT) }, "api", "graphql")]);
    unwritable.forEach((ledger, i) => assert.deepEqual(ran[i], bare, `ledger at ${ledger}`));
    assert.equal(ran.at(-1)!.status, STUB_EXIT, "and the call's OWN failure is still the status, not the ledger's");
  });
});

test("#3466: a signal to the wrapper reaches gh-real (the wrapper no longer exec's it)", () => withHostAsync(async (sandbox) => {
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

