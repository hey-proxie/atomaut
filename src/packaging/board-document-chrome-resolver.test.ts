/**
 * The first test below reads this machine's real disk: a host without Chrome skips, and with CI=true it fails instead.
 * An override that points at nothing is a misconfiguration, so it is never skipped.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveChromeBinary } from "../board/board-document.ts";
import { blankComments } from "../lib/blank-comments.ts";

const SCRIPT = fileURLToPath(new URL("../board/board-document.ts", import.meta.url));

/**
 * #280: `board-report.yml` had never once succeeded, on any route -- the publish step hardcoded
 * `/Applications/Google Chrome.app/...`, which does not exist on the `ubuntu-latest` runner the workflow
 * has run on since it was written. `resolveChromeBinary` replaces that literal with a search: an env-var
 * override, a list of known install locations across both OSes, then a PATH lookup -- each one checked
 * with `existsSync`/`which` rather than executed, so a wrong guess reports "not found" instead of a
 * `spawnSync ... ENOENT` stack trace that names neither the missing browser nor what to do about it.
 */

/**
 * #1551: THIS TEST ASSERTS THE MACHINE, so on a machine with no Chrome it has nothing real to find. The shared
 * `agents` host has none, and every local lab-suite run there showed this one red, which was not the change under test.
 *
 * The probe is the real resolver against real disk state. Only `exists` is wrapped, to record which install
 * locations it checked, so the skip names them; the resolver's own message names the PATH names it tried.
 */
function probeThisMachine(): { found: string } | { missing: string } {
  const checked: string[] = [];
  try {
    return { found: resolveChromeBinary({ exists: (path: string) => { checked.push(path); return existsSync(path); } }) };
  } catch (error) {
    return { missing: `checked ${checked.join(", ")}; ${(error as Error).message}` };
  }
}

test("resolveChromeBinary finds the real Chrome on THIS machine, with no overrides", (context) => {
  const probe = probeThisMachine();
  if ("missing" in probe && process.env.CI !== "true" && !process.env.BOARD_DOCUMENT_CHROME) {
    context.skip(`no Chrome on this machine -- ${probe.missing} Not run, and not a pass; with CI=true this absence fails.`);
    return;
  }
  const found = resolveChromeBinary();
  assert.ok(found.length > 0, "resolveChromeBinary() returned nothing on a machine known to have Chrome");
});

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
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /No Chrome or Chromium found/);
      assert.match(err.message, /BOARD_DOCUMENT_CHROME/);
      assert.doesNotMatch(err.message, /ENOENT|spawnSync/, "must not leak the OS-level spawn failure");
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
