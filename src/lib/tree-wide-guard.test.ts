/**
 * The host's own decisions file may carry `outside.acceptance`, so the tick test hands the outside switches in empty and pins only the env switches.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { doesDeclareTreeWideGuard, runTreeWideGuards, treeWideGuardFilesIn } from "./guards/tree-wide-guard-org-side.ts";
import { answeringProgramsSync } from "./stand-ins/stand-in-programs.test.support.ts";
import type { SeenCommand } from "./tree-wide-guard.types.ts";

const MARKED = `import { test } from "node:test";\nimport { declareTreeWideGuard } from "@hey-proxie/toolchain/lib/tree-wide-guard";\ndeclareTreeWideGuard();\ntest("x", () => {});\n`;

test("(1503 a) a file declares itself a tree-wide guard by IMPORTING the marker AND CALLING it, from either declared specifier, and by nothing else", () => {
  assert.equal(doesDeclareTreeWideGuard(MARKED), true, "POSITIVE CONTROL: the marked fixture is seen");
  assert.equal(doesDeclareTreeWideGuard(MARKED.replace("@hey-proxie/toolchain/lib/tree-wide-guard", "agent-org/tree-wide-guard")), true, "the tool's own declared export is the second specifier");
  assert.equal(doesDeclareTreeWideGuard(MARKED.replace("declareTreeWideGuard();\n", "")), false, "imported and never called is not a declaration");
  assert.equal(doesDeclareTreeWideGuard(`declareTreeWideGuard();\n`), false, "called with no import of it is not a declaration");
  assert.equal(doesDeclareTreeWideGuard(`// import { declareTreeWideGuard } from "@hey-proxie/toolchain/lib/tree-wide-guard";\n// declareTreeWideGuard();\n`), false, "a comment is not one");
  assert.equal(doesDeclareTreeWideGuard(`const s = "import { declareTreeWideGuard } from '@a11ign/other';"; declareTreeWideGuard();`), false, "another module's specifier is not the marker");
});

test("(1503 b2) by default the listing is git's tracked `*.test.ts` files of `cwd`, and no untracked one is asked for", () => {
  const listed = answeringProgramsSync(({ file, args, cwd }) => (cwd === "/checkout" && file === "git" && args.join(" ") === "ls-files *.test.ts" ? { stdout: "a.test.ts\n" } : { status: 1 }),
    () => treeWideGuardFilesIn("/checkout", { readFile: () => MARKED }));
  assert.deepEqual(listed, ["a.test.ts"]);
});

test("(1503 c2) with the project's rstest config the guards run under THE PROJECT'S runner and its VERDICT line is what is read: absent, fail, REFUSED, or fewer files than asked is not a pass", () => {
  const files = ["packages/guards/a.test.ts", "packages/guards/b.test.ts"];
  const through = (stdout: string, status: number | null = 0) => {
    const seen: SeenCommand = {};
    const run = runTreeWideGuards(files, "/nowhere", { exists: (path) => path.endsWith("scripts/rstest/rstest.config.ts"), env: {},
      spawn: (command, arguments_) => { Object.assign(seen, { command, args: arguments_ }); return { status, stdout }; } });
    return { run, seen };
  };
  const pass = through("noise\nVERDICT pass: 48 tests in 2 files\n");
  assert.equal(pass.run.ok, true, pass.run.lines.join("\n"));
  assert.equal(pass.run.ran, 48);
  const joined = [pass.seen.command, ...(pass.seen.args ?? [])].join(" ");
  assert.match(joined, /rstest run --config scripts\/rstest\/rstest\.config\.ts packages\/guards\/a\.test\.ts packages\/guards\/b\.test\.ts$/, "the project's runner, over exactly the discovered files");
  assert.doesNotMatch(joined, /--test/, "not node's runner");
  assert.equal(through("VERDICT fail: 48 tests in 2 files\n", 1).run.ok, false);
  assert.equal(through("VERDICT REFUSED: 0 tests in 2 files\n", 1).run.ok, false);
  assert.equal(through("VERDICT pass: 48 tests in 2 files\n", 1).run.ok, false, "a verdict line over a failing exit is not a pass");
  const none = through("all good, trust me\n");
  assert.equal(none.run.ok, false, "exit 0 and no VERDICT line: an unread verdict is not a pass");
  assert.match(none.run.lines.join("\n"), /no VERDICT line/);
  const short = through("VERDICT pass: 12 tests in 1 files\n");
  assert.equal(short.run.ok, false, "one of two guard files ran: that is not a pass");
  assert.match(short.run.lines.join("\n"), /1 of 2 guard file/);
  assert.equal(through("VERDICT pass: 0 tests in 2 files\n").run.ok, false, "zero tests is not a pass");
  const unfinished = through("VERDICT fail: 1 of 2 files has no result: packages/guards/b.test.ts\n");
  assert.equal(unfinished.run.ok, false, "HEY-577: a run with a file that has no result is not a pass");
  assert.deepEqual([unfinished.run.ran, unfinished.run.lines], [0, ["VERDICT fail: 1 of 2 files has no result: packages/guards/b.test.ts"]], "its count is not read as tests that ran, and the line is passed on");
});
