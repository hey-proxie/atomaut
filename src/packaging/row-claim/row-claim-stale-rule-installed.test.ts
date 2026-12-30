import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";

import ts from "typescript";

import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { installedLayoutOf } from "../../row-claim/stale-rule-guard/installed-copy.ts";

/**
 * THE INSTALLED LAYOUT (#3188), in the shape that broke: a consumer repository that tracks NOTHING under `node_modules/`, holding the tool at
 * pnpm's real path, which is where `import.meta.url` points. The guard files are written, never committed -- a committed copy would make the
 * pathspec match a tracked file and hide the defect this test exists for.
 */
const SHA = "fdb27f9190678ff9ab77806a839915c15011717c";
const PNPM_DIR = `node_modules/.pnpm/agent-org@https+++codeload.github.com+a11ign+agent-org+tar.gz+${SHA}_typescript@6.0.3/node_modules/agent-org`;

/** `git` as a consumer repository that tracks nothing under `node_modules/` answers it: a work tree, with no file under any path asked for. The installed layout should not ask it at all. */
const untrackedGit = standInForFile(({ file, args, cwd }) => (file === "git" ? { stdout: args.includes("--show-toplevel") ? cwd : "" } : undefined));
after(untrackedGit);
/** Imported once `git` is answered: the fixture asks it where the repository is when it loads. */
const { importFresh, TOOL_ROOT } = await import("./row-claim-stale-rule-fixture.ts");

/** The parts `blank-comments.ts` imports, which an install holds beside it. */
const BLANKING_PARTS = ["code-frames", "code-tokens", "frame-stack", "jsx-frames", "scan", "token-patterns"];
const GUARD_PARTS = ["checkout-copy", "git-comparison", "installed-copy", "rule-files"];

/**
 * Writes the guard and its modules under `directory` and imports the guard from there. The imported modules are transpiled to JavaScript, because Node 24 will not strip types under node_modules.
 * The guard reads row-claim.ts and the rule file as text, so those two stay TypeScript. The guard is a leaf and spawns no `gh`, so the question for GitHub is handed to it by its caller.
 * @param directory the install directory the tool is written under
 */
async function guardInstalled(directory: string = PNPM_DIR) {
  const root = temporaryDirectory("a11y-stale-rule-");
  const source = (relativePath: string) => readFileSync(join(TOOL_ROOT, relativePath), "utf8");
  const built = (relativePath: string) => ts.transpileModule(source(relativePath), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, rewriteRelativeImportExtensions: true } }).outputText;
  const files = { "package.json": '{"type":"module"}\n',
    "src/row-claim/stale-rule-guard.js": built("src/row-claim/stale-rule-guard.ts"),
    ...Object.fromEntries(GUARD_PARTS.map((part) => [`src/row-claim/stale-rule-guard/${part}.js`, built(`src/row-claim/stale-rule-guard/${part}.ts`)])),
    "src/lib/local-import-closure.js": built("src/lib/local-import-closure.ts"), "src/lib/git-environment.js": built("src/lib/git-environment.ts"),
    "src/lib/blank-comments.js": built("src/lib/blank-comments.ts"),
    ...Object.fromEntries(BLANKING_PARTS.map((part) => [`src/lib/blank-comments/${part}.js`, built(`src/lib/blank-comments/${part}.ts`)])),
    "src/lib/versions/release-tag.js": built("src/lib/versions/release-tag.ts"),
    "src/row-claim/own-pr-health-rule.ts": "export const inBuildReason = () => null;\n",
    "src/row-claim.ts": 'import { inBuildReason } from "./row-claim/own-pr-health-rule.ts";\nexport { inBuildReason };\n' };
  for (const [relativePath, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, directory, relativePath)), { recursive: true });
    writeFileSync(join(root, directory, relativePath), text);
  }
  const guard = await importFresh(join(root, directory, "src/row-claim/stale-rule-guard.js"), `installed=${encodeURIComponent(root)}`);
  const installedCopy = await importFresh(join(root, directory, "src/row-claim/stale-rule-guard/installed-copy.js"), `installed=${encodeURIComponent(root)}`);
  return { root, guard, installedCopy };
}

const RULE = "src/row-claim/own-pr-health-rule.ts";

test("#3188: the installed layout names the install and never answers 'matches no tracked file'", async () => {
  const { guard, installedCopy } = await guardInstalled();
  const asked: string[] = [];
  const level = guard.staleRuleReason({ compare: (sha: string) => { asked.push(sha); return { status: "identical", files: [] }; } });
  assert.equal(level, null, "POSITIVE CONTROL: an install level with main is the PASS, and it is reachable from a layout git does not track");
  assert.deepEqual(asked, [SHA], "the question put to GitHub is about the commit the install directory names");

  const unreadable = guard.staleRuleReason({ compare: () => null });
  assert.match(unreadable, /CANNOT ASK/);
  assert.match(unreadable, /INSTALLED copy/);
  assert.doesNotMatch(unreadable, /matches no tracked file/, "the refusal this row exists to remove");

  const unasked = guard.staleRuleReason();
  assert.match(unasked, /CANNOT ASK.*INSTALLED copy[\s\S]*nothing was given to ask GitHub with/, "named, so a caller that forgot the question is not read as a network outage");
  assert.equal(installedCopy.REPOSITORY, "a11ign/agent-org", "the repository the caller aims the code host's compare at");
});

test("#3188: POSITIVE CONTROL -- an installed pin BEHIND main on a rule file is REFUSED as stale, naming the file and the commit", async () => {
  const { guard } = await guardInstalled();
  const reason = guard.staleRuleReason({ compare: () => ({ status: "ahead", files: [RULE, "src/readings/dora.ts"] }) });
  assert.ok(reason, "a pin behind main on a rule module must not produce a verdict");
  assert.match(reason, /INSTALLED COPY OF THE RULE/);
  assert.match(reason, new RegExp(SHA.slice(0, 12)));
  assert.match(reason, /src\/row-claim\/own-pr-health-rule\.ts/, "naming what moved");
  assert.doesNotMatch(reason, /dora\.ts/, "and only the rule files, not everything main changed");
});

test("#3188: an installed pin behind main on UNRELATED files is current -- not a blanket refusal", async () => {
  const { guard } = await guardInstalled();
  assert.equal(guard.staleRuleReason({ compare: () => ({ status: "ahead", files: ["src/readings/dora.ts", "README.md"] }) }), null);
  assert.equal(guard.staleRuleReason({ compare: () => ({ status: "behind", files: [] }) }), null, "an install AHEAD of main is not stale");
  assert.ok(guard.staleRuleReason({ compare: () => ({ status: "ahead", files: ["src/row-claim.ts"] }) }), "the entry file itself is a rule file");
});

test("#3188: a compare list at GitHub's cap may have been cut, so it cannot clear the pin", async () => {
  const { guard } = await guardInstalled();
  const files = Array.from({ length: 300 }, (_, i) => `src/other-${i}.ts`);
  assert.match(guard.staleRuleReason({ compare: () => ({ status: "ahead", files }) }), /BEHIND/);
});

test("#3188: an install directory that names no commit is CANNOT ASK by name, not a pathspec refusal", async () => {
  const { guard } = await guardInstalled("node_modules/agent-org");
  const reason = guard.staleRuleReason({ compare: () => ({ status: "identical", files: [] }) });
  assert.match(reason, /CANNOT ASK/);
  assert.match(reason, /names no commit/);
});

test("#3188: installedLayoutOf reads the sha off pnpm's directory and says 'not installed' for a checkout", () => {
  assert.deepEqual(installedLayoutOf(`/c/${PNPM_DIR}/src/row-claim.ts`),
    { installed: true, sha: SHA, packageRoot: `/c/${PNPM_DIR}` });
  assert.equal(installedLayoutOf("/r/src/row-claim.ts").installed, false);
  assert.equal(installedLayoutOf("/r/packages/agent-org/src/row-claim.ts").installed, false);
});
