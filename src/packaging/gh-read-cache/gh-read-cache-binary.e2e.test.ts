/**
 * A BINARY DOWNLOAD THROUGH THE ETAG PATH (HEY-669). A bare `api <path>` GET is asked with `-i`, and the head was cut off with `grep`, which prints no line
 * number for a file holding a NUL: the caller got nothing and exit 0, and that nothing was kept, both as the read's entry and under the ETag.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { renderedWrapper, runSh } from "../gh-wrapper/gh-wrapper-run.test.support.ts";
import { host } from "./gh-read-cache.test.support.ts";

const WRAPPER = renderedWrapper("gh-read-cache-binary-render-");
const DOWNLOAD = ["api", "repos/o/r/tarball/v1"];
const TAG = '"tarball-tag"';
/** A NUL early, a blank line and no final newline: what a head cut by a text tool gets wrong. */
const BYTES = Buffer.from([0x1f, 0x8b, 0x00, 0xff, 0x0a, 0x0a, 0x00, 0x80, 0x0d, 0x0a, 0x42]);

/**
 * A host whose stub answers `body` under a response head, and a 304 to a call that carries a tag.
 * @param body the bytes the download is
 * @param headers the head's lines after the status line
 */
function downloads(body: Buffer = BYTES, headers: string[] = [`ETag: ${TAG}`]) {
  const sandbox = host();
  const bodyFile = join(sandbox.root, "body");
  const log = join(sandbox.root, "binary-calls.log");
  const out = join(sandbox.root, "out");
  const stub = join(sandbox.root, "gh-binary");
  writeFileSync(bodyFile, body);
  const head = (status: string) => [`HTTP/2.0 ${status}`, ...headers, ""].map((line) => String.raw`printf '%s\r\n' ` + `'${line}'`);
  writeFileSync(stub, ["#!/bin/sh", `echo "$*" >> "${log}"`,
    'case "$*" in *If-None-Match*)', ...head("304 Not Modified"), "exit 1 ;; esac",
    'case " $* " in *" -i "*)', ...head("200 OK"), ";; esac",
    `cat "${bodyFile}"`, ""].join("\n"), { mode: 0o755 });
  const download = async () => {
    const ran = await runSh(["-c", 'trap "" PIPE; out=$1; shift; exec sh "$@" > "$out"', "sh", out, WRAPPER, ...DOWNLOAD],
      { cwd: sandbox.root, env: { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: sandbox.cfg } });
    return { status: ran.status, stderr: ran.stderr, bytes: readFileSync(out) };
  };
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
  const taggedEntry = () => {
    const folder = join(sandbox.rc, "c");
    const [name] = readdirSync(folder);
    return join(folder, name);
  };
  const expireRead = () => sandbox.age(100);
  return { download, calls, taggedEntry, expireRead };
}

const WHOLE = { status: 0, stderr: "", bytes: BYTES };

test("HEY-669: a binary body arrives byte for byte, with exit 0 and nothing on stderr", async () => {
  const sandbox = downloads();
  assert.deepEqual(await sandbox.download(), WHOLE);
});

test("HEY-669: a repeat inside the read cache's time gives the same bytes with no second call", async () => {
  const sandbox = downloads();
  await sandbox.download();
  assert.deepEqual(await sandbox.download(), WHOLE);
  assert.equal(sandbox.calls().length, 1);
});

test("HEY-669: a 304 replays the same bytes", async () => {
  const sandbox = downloads();
  await sandbox.download();
  sandbox.expireRead();
  assert.deepEqual(await sandbox.download(), WHOLE);
  assert.match(sandbox.calls()[1] ?? "", /If-None-Match: "tarball-tag"/);
});

test("HEY-669: a large kept body is asked about with nothing on stderr, SIGPIPE ignored", async () => {
  const body = Buffer.alloc(1_000_000, BYTES);
  const sandbox = downloads(body);
  await sandbox.download();
  sandbox.expireRead();
  const { status, stderr, bytes } = await sandbox.download();
  assert.deepEqual({ status, stderr }, { status: 0, stderr: "" });
  assert.ok(bytes.equals(body), `${bytes.length} of ${body.length} bytes`);
});

test("HEY-669: an ETag entry with no body is not asked with, and the whole answer replaces it", async () => {
  const sandbox = downloads();
  await sandbox.download();
  writeFileSync(sandbox.taggedEntry(), `${TAG}\n`);
  sandbox.expireRead();
  assert.deepEqual(await sandbox.download(), WHOLE);
  assert.doesNotMatch(sandbox.calls()[1] ?? "", /If-None-Match/);
  sandbox.expireRead();
  assert.deepEqual(await sandbox.download(), WHOLE);
  assert.match(sandbox.calls()[2] ?? "", /If-None-Match/);
});

test("HEY-669: a line of the body that reads as an ETag header is not taken for the answer's tag", async () => {
  const body = Buffer.from('first line\n\nETag: "from-the-body"\n');
  const sandbox = downloads(body, []);
  await sandbox.download();
  sandbox.expireRead();
  assert.deepEqual(await sandbox.download(), { ...WHOLE, bytes: body });
  assert.doesNotMatch(sandbox.calls()[1] ?? "", /If-None-Match/);
});
