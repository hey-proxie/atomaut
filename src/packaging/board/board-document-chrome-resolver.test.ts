/**
 * The search on facts each test gives it. `board-document-chrome-resolver.e2e.test.ts` runs it on this machine's real disk.
 * An override that points at nothing is a misconfiguration, so it is never skipped.
 *
 * #280: `board-report.yml` had never once succeeded, on any route -- the publish step hardcoded
 * `/Applications/Google Chrome.app/...`, which does not exist on the `ubuntu-latest` runner the workflow
 * has run on since it was written. `resolveChromeBinary` replaces that literal with a search: an env-var
 * override, a list of known install locations across both OSes, then a PATH lookup -- each one checked
 * with `existsSync`/`which` rather than executed, so a wrong guess reports "not found" instead of a
 * `spawnSync ... ENOENT` stack trace that names neither the missing browser nor what to do about it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { resolveChromeBinary } from "../../board/board-document.ts";
import { blankComments } from "../../lib/blank-comments.ts";

const SCRIPT = fileURLToPath(new URL("../../board/board-document.ts", import.meta.url));

test("the env var override is used when it points at something real", () => {
  const found = resolveChromeBinary({
    env: { BOARD_DOCUMENT_CHROME: "/fake/but/checked/chrome" },
    exists: (p) => p === "/fake/but/checked/chrome",
  });
  assert.equal(found, "/fake/but/checked/chrome");
});

test("the env var override REFUSES with a readable message when it points at nothing, rather than trying candidates", () => {
  assert.throws(
    () => resolveChromeBinary({ env: { BOARD_DOCUMENT_CHROME: "/nonexistent/chrome" }, exists: () => false }),
    /BOARD_DOCUMENT_CHROME=\/nonexistent\/chrome does not exist/,
  );
});

test("falls through the candidate list to the one that exists", () => {
  const found = resolveChromeBinary({
    env: {},
    exists: (p) => p === "/usr/bin/google-chrome-stable",
  });
  assert.equal(found, "/usr/bin/google-chrome-stable");
});

test("falls back to PATH when no candidate path exists", () => {
  const found = resolveChromeBinary({
    env: {},
    exists: () => false,
    which: (name) => (name === "chromium" ? "/snap/bin/chromium" : ""),
  });
  assert.equal(found, "/snap/bin/chromium");
});

test("REFUSES with a readable sentence naming the env var, never a raw ENOENT, when nothing is found anywhere", () => {
  assert.throws(
    () => resolveChromeBinary({ env: {}, exists: () => false, which: () => "" }),
    (error: unknown) => {
      assert.ok(Error.isError(error));
      assert.match(error.message, /No Chrome or Chromium found/);
      assert.match(error.message, /BOARD_DOCUMENT_CHROME/);
      assert.doesNotMatch(error.message, /ENOENT|spawnSync/, "must not leak the OS-level spawn failure");
      return true;
    },
  );
});

test("main()'s PDF path actually CALLS resolveChromeBinary(), rather than hardcoding a path at the call site", () => {
  const code = blankComments(readFileSync(SCRIPT, "utf8"));
  const chromeAssignment = code.match(/\bchrome\s*=\s*([^;]+);/);
  assert.ok(chromeAssignment, "no `chrome = ...` assignment found in board-document.ts -- the call site "
    + "moved or was renamed, and this scan needs updating rather than silently examining nothing");
  assert.match(chromeAssignment[1], /^chromeOrRefuse\(\)$/,
    `the call site assigns \`chrome = ${chromeAssignment[1].trim()}\`, not the resolver's return value -- `
      + "this is issue #280's exact defect: a hardcoded path bypassing the cross-platform search");
  assert.match(code, /function chromeOrRefuse\(\): string \{\s*try \{\s*return resolveChromeBinary\(\);/, "and `chromeOrRefuse` answers what the resolver found");
});
