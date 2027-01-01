/**
 * What one `gh` read through the wrapper costs in programs (HEY-677). The board asks GitHub again and again whether something changed and is answered
 * 304, and on 2027-01-01 the wrapper started over 50 programs for each of those answers. Every program the wrapper can reach is a counting stand-in on a
 * `PATH` that holds nothing else, so one it starts and nobody listed fails the call instead of going uncounted.
 *
 * The cases after the count hold what the shell now works out by itself to what the programs it replaced said.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { renderedWrapper, runSh } from "./gh-wrapper-run.test.support.ts";

const PROGRAMS = "awk cat chmod cut date find flock git grep head mkdir mktemp mv rm sed sha1sum sleep tail timeout tr wc".split(" ");
const BOUND = 16;
const BODY = '{"full_name":"o/r"}';
const ETAG = '"e1"';

const wrapper = renderedWrapper("gh-programs-");
const root = temporaryDirectoryForFile("gh-programs-");
const bin = join(root, "bin");
const log = join(root, "programs.log");
const config = join(root, "config");
const pace = join(root, "pace");
const temporary = join(root, "tmp");
const repository = join(root, "repository");

/** The system's own `program`: what a caller's `PATH` puts in front of it would be counted with it. */
const realPath = (program: string): string => {
  const found = ["/usr/bin", "/bin"].map((folder) => join(folder, program)).find((path) => existsSync(path));
  assert.ok(found, `no ${program} on this machine`);
  return found;
};
const standIn = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} >> '${log}'\n${body}\n`, { mode: 0o755 });

for (const folder of [bin, config, temporary, join(repository, ".git"), join(repository, "below")]) mkdirSync(folder, { recursive: true });
for (const program of PROGRAMS) standIn(program, `exec '${realPath(program)}' "$@"`);
symlinkSync(realPath("sh"), join(bin, "sh"));
const CRLF = String.raw`\r\n`;
const HELD = "*If-None-Match*";
const answering = (notModified: string, fresh: string): string => [`case "$*" in`, `  ${HELD}) ${notModified} ;;`, `  *) ${fresh} ;;`, "esac"].join("\n");
const head = (...lines: string[]): string => [...lines, "", ""].join(CRLF);

standIn("gh-real", answering(`printf '${head("HTTP/2.0 304 Not Modified", `Etag: ${ETAG}`)}'; echo 'gh: HTTP 304' >&2; exit 1`, `printf '${head("HTTP/2.0 200 OK", `Etag: W/${ETAG}`)}%s' '${BODY}'`));
writeFileSync(join(config, "hosts.yml"), "github.com:\n    user: a-worker\n");
writeFileSync(join(repository, ".git", "HEAD"), "ref: refs/heads/main\n");

const environment = {
  PATH: bin,
  HOME: root,
  TMPDIR: temporary,
  GH_CONFIG_DIR: config,
  A11Y_GH_REAL: join(bin, "gh-real"),
  A11Y_GH_PACE_DIR: pace,
  A11Y_GH_READ_CACHE_SECONDS: "0",
  CLAUDE_CODE_SESSION_ID: "session-1",
};

const ledgerLines = () => readFileSync(join(config, "gh-calls.tsv"), "utf8").trimEnd().split("\n").map((line) => line.split("\t"));

const lastLine = () => ledgerLines().at(-1) ?? [];
/** The parts of a ledger `line`'s cache note: the verdict, the arguments' digest, the key's and the repository. */
const noteOf = (line: string[]): string[] => line[9].split(":", 4);

/** The first 8 characters of the cache key of a read in `cwd`, as the wrapper made it with `git symbolic-ref` before. */
const keyWithGit = (cwd: string): string => createHash("sha1").update(["api", "repos/o/r", "", cwd, refOf(cwd)].join("\0")).digest("hex").slice(0, 8);

/** The ref `git` names in `cwd`: none outside a repository and on a detached `HEAD`, where it exits 1. */
function refOf(cwd: string): string {
  try {
    return fixtureGit(cwd, "symbolic-ref", "-q", "HEAD").trimEnd();
  } catch {
    return "";
  }
}

/** An entry's stamp is in whole seconds, and it has expired only once the next one has begun. */
const untilTheEntryExpires = () => new Promise((done) => setTimeout(done, 1100));

test(`a read answered 304 starts at most ${BOUND} programs, \`gh\` itself included, and answers as the first read did`, async () => {
  const first = await read(join(repository, "below"), {});
  assert.deepEqual([first.status, first.stdout, first.stderr], [0, BODY, ""]);
  await untilTheEntryExpires();

  const second = await read(join(repository, "below"), {});

  assert.deepEqual([second.status, second.stdout, second.stderr], [0, BODY, ""]);
  assert.ok(second.programs.length <= BOUND, `${second.programs.length} programs: ${second.programs.toSorted((a, b) => a.localeCompare(b)).join(" ")}`);
  const [time, account, resource, cost, status, command, workspace, caller, session, note] = ledgerLines().at(-1) ?? [];
  assert.match(time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.deepEqual([account, resource, cost, status, command, workspace, session], ["a-worker", "etag", "", "0", "api repos/o/r", "-", "session-1"]);
  assert.ok(caller.includes(process.execPath) && caller.length <= 160, caller);
  assert.match(note, /^miss-no-snapshot:[0-9a-f]{8}:[0-9a-f]{8}:default$/);
  assert.equal(readFileSync(join(pace, "account", "starts"), "utf8").split("\n").filter(Boolean).length, 2);
  assert.deepEqual(readdirSync(temporary), [], "no copy of a response is left behind");
});

const GIT = "git";

/** Reads in each of `names` under `folder`, holds each key to `git`'s, and says for which the wrapper started `git`. */
async function whetherGitWasAsked(folder: string, names: string[]): Promise<Record<string, boolean>> {
  const asked: Record<string, boolean> = {};
  for (const name of names) asked[name] = await readHoldingKey(join(folder, name), name);
  return asked;
}

/** One read in `cwd`, called `name`, whose `sh` is told the `PWD` it keeps, symlinks and all. Answers whether it started `git`. */
async function readHoldingKey(cwd: string, name: string): Promise<boolean> {
  const ran = await read(cwd, { PWD: cwd });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(noteOf(lastLine())[2], keyWithGit(cwd), name);
  return ran.programs.includes(GIT);
}

/** One `api` read through the wrapper in `cwd`, with `changed` over its environment, and the programs it started. */
async function read(cwd: string, changed: NodeJS.ProcessEnv) {
  writeFileSync(log, "");
  const ran = await runSh([wrapper, "api", "repos/o/r"], { env: { ...environment, ...changed }, cwd });
  return { ...ran, programs: readFileSync(log, "utf8").split("\n").filter(Boolean) };
}

test("the cache key names the branch `git` names, and `git` is asked only where the files could say otherwise", async () => {
  const folder = temporaryDirectoryForFile("gh-programs-head-");
  const main = join(folder, "main");
  mkdirSync(join(main, "inside"), { recursive: true });
  fixtureGit(main, "init", "--quiet", "--initial-branch=trunk");
  fixtureGit(main, "commit", "--quiet", "--allow-empty", "--message=first");
  fixtureGit(main, "worktree", "add", "--quiet", "-b", "side/branch", join(folder, "linked"));
  fixtureGit(main, "worktree", "add", "--quiet", "--detach", join(folder, "detached"));
  symlinkSync(join(main, "inside"), join(folder, "link"));
  mkdirSync(join(folder, "plain"));
  const old = join(folder, "symref");
  fixtureGit(folder, "init", "--quiet", "--initial-branch=trunk", old);
  fixtureGit(old, "commit", "--quiet", "--allow-empty", "--message=first");
  unlinkSync(join(old, ".git", "HEAD"));
  symlinkSync("refs/heads/trunk", join(old, ".git", "HEAD"));

  const asked = await whetherGitWasAsked(folder, ["main", "main/inside", "linked", "detached", "plain", "link", "main/.git", "symref"]);

  assert.deepEqual(asked, { main: false, "main/inside": false, linked: false, detached: false, plain: false, link: true, "main/.git": true, symref: true });
});

test("the ledger line names the caller, the account, the session and the repository as the programs it replaced did", async () => {
  writeFileSync(join(config, "hosts.yml"), "github.com:\n    oauth_token: x\n    user:   spaced-worker\n    users:\n        user: second\n");
  const parent = ["sh", "-c", 'sh "$0" api repos/o/r >/dev/null; :', wrapper, "--import", "file:///preload.ts", "--import=other.ts", "a\tb\nc", "x".repeat(200)];
  const session = `bad id!${"y".repeat(80)}`;

  await runSh(parent.slice(1), { env: { ...environment, CLAUDE_CODE_SESSION_ID: session, GH_REPO: "Owner/Re po" }, cwd: repository });

  const line = lastLine();
  const [account, caller, sessionWritten, note] = [line[1], line[7], line[8], line[9]];
  const commandLine = `${parent.join(" ")} `.replaceAll(/[\t\n]/g, " ").replaceAll(/--import(=|\s+)\S+/g, "");
  assert.equal(caller, commandLine.slice(0, 160));
  assert.equal(account, "spaced-worker");
  assert.equal(sessionWritten, `badid${"y".repeat(59)}`);
  assert.match(note, /:Owner_Re_po$/);
  assert.ok(readdirSync(join(config, "read-cache", "e")).some((name) => name.startsWith("owner_re_po~")));
});

/** The caller field of the ledger line of a read whose parent is a shell started with `words`, and then that shell's command line on one line. */
async function callerOf(words: string[]): Promise<string[]> {
  const parent = ["-c", 'sh "$W" api repos/o/r >/dev/null; :', ...words];
  await runSh(parent, { env: { ...environment, W: wrapper }, cwd: repository });
  return [lastLine()[7], `sh ${parent.join(" ")} `];
}

test("a short command line is written whole, and a long one with other bytes than ASCII is cut as `cut` cuts it", async () => {
  const [short, shortLine] = await callerOf(["x"]);
  const [long, longLine] = await callerOf(["é".repeat(200)]);

  assert.equal(short, shortLine);
  const cut = await runSh(["-c", 'printf %s "$0" | cut -c1-160', longLine], { env: environment });
  assert.equal(long, cut.stdout.trimEnd());
});

test("a body with no final newline and a NUL in it is stored and replayed byte for byte", async () => {
  const own = join(root, "bytes-config");
  mkdirSync(own);
  const realGh = join(root, "gh-bytes");
  const printed = String.raw`one\n\ntwo\000three`;
  writeFileSync(realGh, `#!/bin/sh\n${answering(`printf '${head("HTTP/2.0 304 Not Modified")}'; exit 1`, `printf '${head("HTTP/2.0 200 OK", 'ETag:  W/"e2"')}${printed}'`)}\n`, { mode: 0o755 });
  const body = "one\n\ntwo\0three";

  const first = await read(repository, { GH_CONFIG_DIR: own, A11Y_GH_REAL: realGh });
  const second = await read(repository, { GH_CONFIG_DIR: own, A11Y_GH_REAL: realGh });

  assert.deepEqual([first.status, first.stdout, second.status, second.stdout], [0, body, 0, body]);
  const stored = (folder: string) => onlyFile(join(own, "read-cache", folder));
  assert.equal(stored("c"), `"e2"\n${body}`);
  assert.equal(stored("e").slice(stored("e").indexOf("\n") + 1), body);
});

/** The text of the one file of `folder`. */
function onlyFile(folder: string): string {
  const [name] = readdirSync(folder);
  return readFileSync(join(folder, name), "utf8");
}

const uptimeSeconds = (): number => Number(readFileSync("/proc/uptime", "utf8").split(" ", 1)[0]);

test("a call waits for the minute's budget, and the starts outside the window are dropped", async () => {
  const own = join(root, "paced");
  mkdirSync(join(own, "account"), { recursive: true });
  const now = Math.round(uptimeSeconds() * 1000);
  const old = now - 3_600_000;
  writeFileSync(join(own, "account", "starts"), `${old}\nnot-a-time\n\n${now}\n`);

  const ran = await read(repository, { A11Y_GH_PACE_DIR: own, A11Y_GH_PACE_PER_MINUTE: "1", A11Y_GH_PACE_WINDOW_MS: "1500", A11Y_GH_READ_CACHE: "off" });

  assert.equal(ran.status, 0, ran.stderr);
  assert.ok(ran.programs.includes("sleep"), ran.programs.join(" "));
  const starts = readFileSync(join(own, "account", "starts"), "utf8").split("\n").filter(Boolean).map(Number);
  assert.equal(starts.length, 1, `only its own start is left: ${starts}`);
  assert.ok(starts[0] >= now + 1500, `it started ${starts[0] - now} ms after the one before`);
});

const BIG = "x".repeat(300_000);

/** A `gh` that answers any call with 200, an `ETag` and `BIG`, with a config folder of its own called `name`; the environment that names both. */
function bigAnswer(name: string): NodeJS.ProcessEnv {
  const own = join(root, name);
  mkdirSync(own);
  const body = join(own, "body");
  writeFileSync(body, BIG);
  const realGh = join(own, "gh");
  writeFileSync(realGh, `#!/bin/sh\nprintf '${head("HTTP/2.0 200 OK", 'ETag: "big"')}'\ncat '${body}'\n`, { mode: 0o755 });
  return { GH_CONFIG_DIR: own, A11Y_GH_REAL: realGh };
}

const entries = (changed: NodeJS.ProcessEnv): string[] => readdirSync(join(String(changed.GH_CONFIG_DIR), "read-cache", "e"));

test("a reader that stops early leaves the whole answer stored", async () => {
  const changed = bigAnswer("early");

  await runSh(["-c", 'sh "$0" api repos/o/r | head -c 1', wrapper], { env: { ...environment, ...changed, PATH: `${bin}:/usr/bin:/bin` }, cwd: repository });

  assert.deepEqual(entries(changed).map((name) => onlyFile(join(String(changed.GH_CONFIG_DIR), "read-cache", "e")).endsWith(`\n${BIG}`) && !name.includes(".")), [true]);
});

test("an entry dropped by a write while it is being stored is not kept without its stamp", async () => {
  const changed = bigAnswer("dropped");
  const path = join(root, "dropping");
  mkdirSync(path);
  const drop = `${realPath("rm")} -f '${String(changed.GH_CONFIG_DIR)}'/read-cache/e/*`;
  writeFileSync(join(path, "cat"), `#!/bin/sh\n${drop}\nexec '${realPath("cat")}' "$@"\n`, { mode: 0o755 });

  const ran = await read(repository, { ...changed, PATH: `${path}:${bin}` });

  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(entries(changed), []);
});
