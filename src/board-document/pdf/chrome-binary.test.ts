/**
 * The search on facts each test gives it. `chrome-binary.e2e.test.ts` runs it on this machine's real disk.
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
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { editionDay } from "../../board/board-discussion.ts";
import { withEnvironment } from "../../lib/stand-ins/environment-fixture.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { Asked } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { resolveChromeBinary } from "./chrome-binary.ts";
import { renderPdfEdition } from "./pdf-edition.ts";

/** Where the editions of this file are rendered, and their intermediate HTML is written. */
const editions = mkdtempSync(join(tmpdir(), "editions-"));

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

after(() => rmSync(editions, { recursive: true, force: true }));

/** The programs started to render an edition, with the environment naming `chrome`: each one's name, and the file it was told to print to. */
function startedToRender(chrome: string): string[] {
  const started: string[] = [];
  const noting = ({ file, args }: Asked) => { started.push(file, ...args.filter((argument) => argument.startsWith("--print-to-pdf="))); return {}; };
  const render = () => renderPdfEdition("# An edition", { outFlag: editions, release: false });
  withEnvironment({ BOARD_DOCUMENT_CHROME: chrome, TMPDIR: editions }, () => answeringProgramsSync(noting, render));
  return started;
}

test("main()'s PDF path actually CALLS resolveChromeBinary(), rather than hardcoding a path at the call site", () => {
  const named = fileURLToPath(import.meta.url);
  assert.deepEqual(startedToRender(named), [basename(named), `--print-to-pdf=${join(editions, `a11ign-board-${editionDay()}.pdf`)}`],
    "the one program started is the browser the search found, here the file the environment names (#280)");
  assert.throws(() => startedToRender("/nonexistent/chrome"), /REFUSING to render: BOARD_DOCUMENT_CHROME=\/nonexistent\/chrome does not exist/,
    "and what the search refuses stops the render");
});
