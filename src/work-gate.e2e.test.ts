// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN against a stub `gh-real` the test writes (`A11Y_GH_REAL`) and the gate's readers are handed a stub `run` and `batch`; no real `gh` starts and nothing reaches the network or any account's config.
/**
 * The gate asks GitHub for no row twice: a label's list is made from the open list when that list is COMPLETE and names every field the label's read asks for, and a read GitHub says is unchanged costs no point.
 * A full open list may have been cut, so nothing is made from it. The rehearsal answers `[]`, which is no connection, and a reader turns that into `null` and not into a crash.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir, tmpDirForFile } from "./lib/tmp-fixture.ts";
import { testEach } from "./lib/test-each.ts";
import { oncePerInput } from "./lib/once-per-input.test.support.ts";

const WORKERS = "a11ign-ai-workers";

const NOW = "2026-10-10T20:00:00Z";

const WRAPPER = (() => {
  const text = readFileSync(fileURLToPath(new URL("../plugins/github/wrapper/gh", import.meta.url)), "utf8");
  const rendered = join(tmpDirForFile("gh-etag-render-"), "gh");
  writeFileSync(rendered, text.replace(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

/**
 * A stub `gh-real` that behaves as `gh api` does with and without `-i`: with it, a header block, a blank line and the body; a request holding the current
 * ETag answers 304 with `gh: HTTP 304` on stderr and exit 1. Without `-i` it prints the body alone. Its version is a file, so a test changes the resource.
 * Its `age` makes every held entry past its 20 s, so the next read is not a hit and has to ask.
 */
const host = () => {
  const root = tmpDir("gh-etag-4899-");
  const cfg = join(root, "cfg");
  mkdirSync(cfg);
  writeFileSync(join(cfg, "hosts.yml"), `github.com:\n    user: ${WORKERS}\n    oauth_token: not-a-token\n`);
  const log = join(root, "calls.log");
  const version = join(root, "version");
  writeFileSync(version, "1");
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh",
    `echo "$*" >> "${log}"`,
    `ver=$(cat "${version}")`,
    "inm=; prev=",
    'for a; do [ "$prev" = -H ] && case "$a" in "If-None-Match: "*) inm=${a#"If-None-Match: "} ;; esac; prev=$a; done',
    'case " $* " in *" -i "*) ;; *) printf "plain-body-v%s\\n" "$ver"; exit 0 ;; esac',
    'if [ -n "$STUB_FORCE_304" ] || [ "$inm" = "\\"v$ver\\"" ]; then',
    '  printf "HTTP/2.0 304 Not Modified\\r\\nEtag: W/\\"v%s\\"\\r\\n\\r\\n" "$ver"; echo "gh: HTTP 304" >&2; exit 1',
    "fi",
    'if [ -n "$STUB_404" ]; then printf "HTTP/2.0 404 Not Found\\r\\nContent-Type: application/json\\r\\n\\r\\n{\\"message\\":\\"Not Found\\"}\\n"; echo "gh: Not Found (HTTP 404)" >&2; exit 1; fi',
    'printf "HTTP/2.0 200 OK\\r\\nEtag: W/\\"v%s\\"\\r\\nContent-Type: application/json\\r\\n\\r\\nbody-v%s\\n" "$ver" "$ver"', ""].join("\n"), { mode: 0o755 });
  const ledger = join(cfg, "gh-calls.tsv");
  const rc = join(cfg, "read-cache");
  const call = (extra: Record<string, string>, ...args: string[]) => {
    const result = spawnSync("sh", [WRAPPER, ...args], { encoding: "utf8", input: "", cwd: root,
      env: { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: cfg, A11Y_GH_LEDGER_NOW: NOW, ...extra } });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
  const resources = () => (existsSync(ledger) ? readFileSync(ledger, "utf8").split("\n").filter(Boolean).map((line) => line.split("\t")[2]) : []);
  const agedEntry = (path: string) => {
    const [first, ...rest] = readFileSync(path, "utf8").split("\n");
    writeFileSync(path, [`${Math.floor(Date.now() / 1000) - 600} ${first.split(" ")[1] ?? ""}`, ...rest].join("\n"));
  };
  const age = () => {
    for (const name of existsSync(join(rc, "e")) ? readdirSync(join(rc, "e")) : []) agedEntry(join(rc, "e", name));
  };
  const setVersion = (v: number) => writeFileSync(version, String(v));
  return { root, rc, call, calls, resources, age, setVersion };
};

const PATH = "repos/o/r/issues";

test("(2a) a second identical read inside 20 s is a `cache` hit and makes no request; past it, the request carries the ETag and a 304 is replayed as the first answer", () => {
  const fakeGh = host();
  const first = fakeGh.call({}, "api", PATH);
  assert.equal(first.stdout, "body-v1\n", "the body alone: the header block is cut off");
  assert.equal(first.status, 0);
  assert.match(fakeGh.calls()[0], /^api -i repos\/o\/r\/issues$/, "the first read asks for headers, with no condition (nothing is held)");

  const inside = fakeGh.call({}, "api", PATH);
  assert.equal(inside.stdout, "body-v1\n");
  assert.equal(fakeGh.calls().length, 1, "INSIDE the entry's 20 s: no second request");

  fakeGh.age();
  const past = fakeGh.call({}, "api", PATH);
  assert.equal(past.stdout, "body-v1\n", "the first answer's bytes");
  assert.equal(past.status, 0, "gh exits 1 on a 304; the caller got an answer and is told so");
  assert.equal(past.stderr, "", "and `gh: HTTP 304` is not leaked");
  assert.equal(fakeGh.calls().length, 2, "a request was made...");
  assert.match(fakeGh.calls()[1], /-H If-None-Match: "v1"/, "...carrying the tag, WITHOUT its `W/` prefix (a prefixed tag came back 200 and cost a point)");
  assert.deepEqual(fakeGh.resources(), ["core", "cache", "etag"], "...and the ledger says which: a 304 is `etag`, which spends no point");
});

test("(2b) the resource changing is a 200: the new body replaces the held one and the next read validates against the NEW tag", () => {
  const fakeGh = host();
  fakeGh.call({}, "api", PATH);
  fakeGh.setVersion(2);
  fakeGh.age();
  const changed = fakeGh.call({}, "api", PATH);
  assert.equal(changed.stdout, "body-v2\n");
  assert.deepEqual(fakeGh.resources().slice(-1), ["core"], "a 200 is a read that spent a point, and is recorded as one");
  fakeGh.age();
  const again = fakeGh.call({}, "api", PATH);
  assert.match(fakeGh.calls().at(-1)!, /If-None-Match: "v2"/, "the tag held is the new one");
  assert.equal(again.stdout, "body-v2\n");
  assert.deepEqual(fakeGh.resources().slice(-1), ["etag"]);
});

test("(2c) `--jq`, `-q` and a named GET are plain reads and revalidate; the form is part of the entry's key", () => {
  const fakeGh = host();
  fakeGh.call({}, "api", PATH, "--jq", ".[0]");
  fakeGh.call({}, "api", "--method", "GET", PATH, "-q", ".[1]");
  fakeGh.age();
  fakeGh.call({}, "api", PATH, "--jq", ".[0]");
  fakeGh.call({}, "api", "--method", "GET", PATH, "-q", ".[1]");
  const conditional = fakeGh.calls().filter((c) => c.includes("If-None-Match"));
  assert.equal(conditional.length, 2, "each form held its own tag");
  assert.deepEqual(fakeGh.resources().slice(-2), ["etag", "etag"]);
});

function callTwiceAged(fakeGh: ReturnType<typeof host>, args: string[]): void {
  fakeGh.age();
  fakeGh.call({}, ...args);
  fakeGh.age();
  fakeGh.call({}, ...args);
}

test("(2d) a call whose printed bytes the wrapper could not cut a header block off is left exactly as it was: no `-i`, no condition, and a write is never conditional", () => {
  const fakeGh = host();
  const cases: string[][] = [
    ["api", PATH, "--paginate"],
    ["api", PATH, "-H", "Accept: application/vnd.github.diff"],
    ["api", PATH, "--template", "{{.}}"],
    ["api", PATH, "-f", "state=closed"],
    ["api", "--method", "PATCH", PATH],
    ["api", "graphql", "-f", "query={viewer{login}}"],
    ["api", PATH, "-i"],
    ["api", "rate_limit"],
  ];
  for (const args of cases) callTwiceAged(fakeGh, args);
  const withCondition = fakeGh.calls().filter((c) => c.includes("If-None-Match"));
  assert.deepEqual(withCondition, [], "none of these asks conditionally");
  assert.ok(fakeGh.calls().every((c) => c.split(" ").filter((a) => a === "-i").length <= 1 && !/^api -i .*(--paginate|--method PATCH|graphql)/.test(c)), `no \`-i\` was added to them: ${fakeGh.calls().join(" | ")}`);
  assert.ok(fakeGh.calls().length >= cases.length, "POSITIVE CONTROL: every one of them reached the stub");
});

test("(2e) a 304 with nothing held to replay is NOT an answer: gh's own status and message stand, and nothing is invented", () => {
  const fakeGh = host();
  fakeGh.call({}, "api", PATH);
  fakeGh.age();
  rmSync(join(fakeGh.rc, "c"), { recursive: true, force: true });
  const lost = fakeGh.call({ STUB_FORCE_304: "1" }, "api", PATH);
  assert.equal(lost.status, 1);
  assert.equal(lost.stdout, "");
  assert.match(lost.stderr, /HTTP 304/);
});

type MissingRead = ReturnType<ReturnType<typeof host>["call"]>;

/** The one read of a resource that is not there, which four cases look at; what it stored is counted before its folder goes. */
const missingRead = oncePerInput(() => {
  const fakeGh = host();
  const missing = fakeGh.call({ STUB_404: "1" }, "api", PATH);
  return { missing, stored: existsSync(join(fakeGh.rc, "c")) ? readdirSync(join(fakeGh.rc, "c")).length : 0 };
});

const MISSING_READ_CHECKS: { name: string; check: (missing: MissingRead, stored: number) => void }[] = [
  { name: "exits 1", check: (missing) => assert.equal(missing.status, 1) },
  { name: "prints the body gh printed", check: (missing) => assert.equal(missing.stdout, '{"message":"Not Found"}\n') },
  { name: "prints the message gh printed", check: (missing) => assert.match(missing.stderr, /Not Found \(HTTP 404\)/) },
  {
    name: "stores nothing",
    check: (_missing, stored) => assert.equal(stored, 0, "an error is never stored as the answer to the next read"),
  },
];

testEach("(2f) an error is what gh printed: the header block is cut off, the body and the message and the exit status stay, and nothing is held", MISSING_READ_CHECKS, (testCase) => {
  const { missing, stored } = missingRead();
  testCase.check(missing, stored);
});

test("(2g) `A11Y_GH_READ_CACHE=off` turns it off with the rest: the call is the caller's, byte for byte", () => {
  const fakeGh = host();
  fakeGh.call({ A11Y_GH_READ_CACHE: "off" }, "api", PATH);
  fakeGh.call({ A11Y_GH_READ_CACHE: "off" }, "api", PATH);
  assert.deepEqual(fakeGh.calls(), [`api ${PATH}`, `api ${PATH}`]);
  assert.equal(fakeGh.call({ A11Y_GH_READ_CACHE: "off" }, "api", PATH).stdout, "plain-body-v1\n");
});
