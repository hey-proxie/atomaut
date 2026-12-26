// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here, against a stub `gh-real` (`A11Y_GH_REAL`) and a stub `herdr` (`HERDR_BIN_PATH`) the test writes; no real `gh` or herdr starts and nothing reaches the network or any account's config.

import { test } from "node:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { oncePerInput } from "../../lib/git/once-per-input.test.support.ts";
import assert from "node:assert/strict";

const SESSION = "593792d3-21f4-4deb-baa9-12403b79ecfe";
const WORKSPACE = "w6";
const ROLE = "product-manager";
const MARK = `<!-- decided-by: ${ROLE} run: ${SESSION} -->`;
/** A status nothing else here returns, so a result carrying it can only have come from the stub. */
const STUB_EXIT = 7;

/**
 * The wrapper's own text with its `@@name@@` placeholders filled by paths nothing here uses (every one is overridden by an environment variable below).
 * Several roles post as one account, so a comment cannot say which of them decided; the wrapper is the one place every post passes, and it appends the `decided-by` line to the body of `issue comment`, `pr comment` and `pr review`.
 * A body already ending in that line gets no second one, and the role is never guessed: a herdr label that is not a plain name leaves the body unchanged.
 * A body file that cannot be read or copied is handed to gh as given.
 */
const WRAPPER = (() => {
  const text = readFileSync(fileURLToPath(new URL("../../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
  const rendered = join(temporaryDirectoryForFile("gh-attribution-render-"), "gh");
  writeFileSync(rendered, text.replaceAll(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

/**
 * `run` makes a call from a known seat unless `extra` removes it.
 * `received` is NULL when the stub was never run, which is not "no arguments".
 */
const host = () => {
  const root = temporaryDirectory("gh-attribution-486-");
  const config = join(root, "cfg");
  const scratch = join(root, "tmp");
  mkdirSync(config);
  mkdirSync(scratch);
  writeFileSync(join(config, "hosts.yml"), "github.com:\n    user: a11ign-ai-leads\n    oauth_token: not-a-token\n");
  const stub = join(root, "gh-real");
  writeFileSync(stub, [
    "#!/bin/sh",
    `: > "${root}/args"`,
    String.raw`for a; do printf '%s\0' "$a" >> "${root}/args"; done`,
    `prev=`,
    `for a; do`,
    `  f=`,
    `  case "$prev" in --body-file|-F) f=$a ;; esac`,
    `  case "$a" in --body-file=*) f=\${a#--body-file=} ;; -F=*) f=\${a#-F=} ;; -F?*) f=\${a#-F} ;; esac`,
    `  [ -n "$f" ] && { cat -- "$f"; printf '%s' '|end|'; } >> "${root}/bodyfile" 2>/dev/null`,
    `  prev=$a`,
    `done`,
    `cat > "${root}/stdin"`,
    `echo "stderr-line" >&2`,
    `exit \${STUB_STATUS:-0}`, ""].join("\n"), { mode: 0o755 });
  const herdr = join(root, "herdr");
  writeFileSync(herdr, [
    "#!/bin/sh",
    `echo "$*" >> "${root}/herdr-asked"`,
    `[ -n "$STUB_HERDR_STATUS" ] && exit "$STUB_HERDR_STATUS"`,
    `printf '{"id":"cli:workspace:get","result":{"type":"workspace_info","workspace":{"active_tab_id":"%s:t1","label":"%s","number":1,"workspace_id":"%s"}}}\\n' "\${STUB_HERDR_ID:-$3}" "\${STUB_LABEL:-${ROLE}}" "\${STUB_HERDR_ID:-$3}"`,
    ""].join("\n"), { mode: 0o755 });
  const hostEnvironment = (extra: Record<string, string>) => ({
    PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: config, HERDR_BIN_PATH: herdr, TMPDIR: scratch,
    A11Y_GH_LEDGER: "off", A11Y_GH_READ_CACHE: "off", ...extra });
  const run = (extra: Record<string, string>, input: string, ...commandArguments: string[]) => {
    const environment: Record<string, string> = { HERDR_WORKSPACE_ID: WORKSPACE, CLAUDE_CODE_SESSION_ID: SESSION, ...extra };
    for (const k of Object.keys(environment)) if (environment[k] === "") delete environment[k];
    const result = spawnSync("sh", [WRAPPER, ...commandArguments], { encoding: "utf8", env: hostEnvironment(environment), input });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const received = (): string[] | null => (existsSync(join(root, "args")) ? readFileSync(join(root, "args"), "utf8").split("\0").slice(0, -1) : null);
  const bodyfiles = () => (existsSync(join(root, "bodyfile")) ? readFileSync(join(root, "bodyfile"), "utf8").split("|end|").slice(0, -1) : []);
  const herdrAsked = () => existsSync(join(root, "herdr-asked"));
  return { root, scratch, run, received, bodyfiles, herdrAsked, stubStdin: () => readFileSync(join(root, "stdin"), "utf8") };
};

const withHost = (scenario: (h: ReturnType<typeof host>) => void) => () => {
  const sandbox = host();
  try { scenario(sandbox); } finally { rmSync(sandbox.root, { recursive: true, force: true }); }
};

/** Every spelling of the two body flags on one `issue comment`: the wrapper rewrites argument by argument, so one call shows each. */
const issueComment = oncePerInput(() => {
  const sandbox = host();
  const path = join(sandbox.root, "body.md");
  writeFileSync(path, "line one\nline two\n");
  const given = ["issue", "comment", "12", "--body", "the decision", "--body=X", "-bX", "-b=X", "--body-file", path, "-F", path, `--body-file=${path}`, `-F${path}`, `-F=${path}`];
  const result = sandbox.run({}, "", ...given);
  const seen = { path, given, result, args: sandbox.received(), files: sandbox.bodyfiles(), source: readFileSync(path, "utf8") };
  rmSync(sandbox.root, { recursive: true, force: true });
  return seen;
});

/** A `pr comment` with its body given short and its file on stdin. */
const prComment = oncePerInput(() => {
  const sandbox = host();
  sandbox.run({}, "from stdin\n", "pr", "comment", "34", "-b", "a note", "--body-file", "-");
  const seen = { args: sandbox.received(), files: sandbox.bodyfiles() };
  rmSync(sandbox.root, { recursive: true, force: true });
  return seen;
});

/** A `pr review` whose stub fails, with an argument holding a space and a quote. */
const prReview = oncePerInput(() => {
  const sandbox = host();
  const result = sandbox.run({ STUB_STATUS: String(STUB_EXIT) }, "", "pr", "review", "34", "--approve", "--body", "lgtm", "--repo", "a b/c'd");
  const seen = { status: result.status, args: sandbox.received(), scratch: readdirSync(sandbox.scratch) };
  rmSync(sandbox.root, { recursive: true, force: true });
  return seen;
});

const FROM_FILE = `line one\nline two\n\n${MARK}\n`;

test("#486: `issue comment --body X` from a known session reaches gh-real with X plus the trailing line naming the role and that session", () => {
  const { args, result, given } = issueComment();
  assert.deepEqual(args?.slice(0, 5), ["issue", "comment", "12", "--body", `the decision\n\n${MARK}`]);
  assert.equal(args?.length, given.length, "no argument is added or dropped");
  assert.equal(result.stderr, "stderr-line\n", "POSITIVE CONTROL: the stub ran, and its stderr came through unchanged");
});

test("#486: `--body-file <path>` reaches gh-real as a file holding the body plus the line, and the caller's own file is left as it was", () => {
  const { args, path, files, source } = issueComment();
  assert.ok(args, "POSITIVE CONTROL: gh-real was reached");
  assert.equal(args[8], "--body-file");
  assert.notEqual(args[9], path, "gh is given the scratch copy");
  assert.equal(files[0], FROM_FILE);
  assert.equal(source, "line one\nline two\n", "the caller's file is not rewritten");
});

test("#486: `--body-file -` reads the body from stdin and gh-real gets it, with the line, as a file", () => {
  const { args, files } = prComment();
  assert.ok(args, "POSITIVE CONTROL: gh-real was reached");
  assert.equal(args[5], "--body-file");
  assert.notEqual(args[6], "-");
  assert.deepEqual(files, [`from stdin\n\n${MARK}\n`]);
});

test("#486: `pr review --body X` and `pr comment --body X` are rewritten the same way", () => {
  assert.deepEqual(prReview().args?.slice(0, 6), ["pr", "review", "34", "--approve", "--body", `lgtm\n\n${MARK}`]);
  assert.deepEqual(prComment().args?.slice(0, 5), ["pr", "comment", "34", "-b", `a note\n\n${MARK}`]);
});

test("#486: every spelling of the body flag is rewritten: `--body=X`, `-bX`, `-b=X`, `--body-file=P`, `-FP`, `-F P`", () => {
  const { args, path, files } = issueComment();
  assert.ok(args, "POSITIVE CONTROL: gh-real was reached");
  assert.deepEqual(args.slice(5, 8), [`--body=X\n\n${MARK}`, `-bX\n\n${MARK}`, `-b=X\n\n${MARK}`]);
  assert.equal(args[10], "-F");
  for (const flag of args.slice(9)) assert.ok(!flag.includes(path), `${flag}: the argument names the scratch copy, not the caller's file`);
  assert.deepEqual(files, Array.from({ length: 5 }, () => FROM_FILE), "each of the five file spellings hands gh the body plus the line");
});

test("#486: a call with no known session reaches gh-real with the body UNCHANGED, whichever way it is unknown", withHost((sandbox) => {
  const body = ["issue", "comment", "12", "--body", "x"];
  sandbox.run({ HERDR_WORKSPACE_ID: "" }, "", ...body);
  assert.deepEqual(sandbox.received(), body, "no workspace id");
  assert.equal(sandbox.herdrAsked(), false, "and herdr was not asked");
  sandbox.run({ STUB_HERDR_STATUS: "1" }, "", ...body);
  assert.deepEqual(sandbox.received(), body, "herdr failed");
  assert.equal(sandbox.herdrAsked(), true, "POSITIVE CONTROL: herdr was asked, so the unchanged body is its failure and not a wrapper that never looked");
  sandbox.run({ STUB_HERDR_ID: "w99" }, "", ...body);
  assert.deepEqual(sandbox.received(), body, "an answer for another workspace");
  sandbox.run({ STUB_LABEL: "x-->y" }, "", ...body);
  assert.deepEqual(sandbox.received(), body, "a label that would close the comment");
}));

test("#486: with a role and NO run id the line carries the role only, and a Codex thread id names the run when there is no Claude session", withHost((sandbox) => {
  sandbox.run({ CLAUDE_CODE_SESSION_ID: "" }, "", "issue", "comment", "12", "--body", "x");
  assert.deepEqual(sandbox.received(), ["issue", "comment", "12", "--body", `x\n\n<!-- decided-by: ${ROLE} -->`]);
  sandbox.run({ CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "01a109e5-898a" }, "", "issue", "comment", "12", "--body", "x");
  assert.deepEqual(sandbox.received(), ["issue", "comment", "12", "--body", `x\n\n<!-- decided-by: ${ROLE} run: 01a109e5-898a -->`]);
}));

test("#486: NEGATIVE CONTROL: `issue list` and `pr view` reach gh-real with their arguments unchanged, and herdr is never asked", withHost((sandbox) => {
  for (const commandArguments of [["issue", "list", "--label", "ready", "--json", "number"], ["pr", "view", "34", "--json", "body", "--jq", ".body"]]) {
    sandbox.run({}, "", ...commandArguments);
    assert.deepEqual(sandbox.received(), commandArguments);
  }
  assert.equal(sandbox.herdrAsked(), false);
  sandbox.run({}, "", "issue", "create", "--title", "t", "--body", "b");
  assert.deepEqual(sandbox.received(), ["issue", "create", "--title", "t", "--body", "b"]);
  assert.equal(sandbox.herdrAsked(), false);
}));

test("#486: a body that cannot be rewritten is posted UNCHANGED and never refused", withHost((sandbox) => {
  const marked = `done\n\n<!-- decided-by: ceo run: abc -->`;
  const unchanged = ["issue", "comment", "12", "--body", marked, "--body-file", join(sandbox.root, "no-such-file.md"), "--edit-last"];
  sandbox.run({}, "", ...unchanged);
  assert.deepEqual(sandbox.received(), unchanged);
  const path = join(sandbox.root, "body.md");
  writeFileSync(path, "x");
  sandbox.run({ TMPDIR: join(sandbox.root, "no-such-dir") }, "", "issue", "comment", "12", "--body-file", path);
  assert.deepEqual(sandbox.received(), ["issue", "comment", "12", "--body-file", path]);
}));

test("#486: the exit status and stderr pass through, an argument with a space or a quote arrives intact, and no scratch file is left behind", () => {
  const { status, args, scratch } = prReview();
  assert.equal(status, STUB_EXIT);
  assert.ok(args, "POSITIVE CONTROL: gh-real was reached");
  assert.deepEqual(args.slice(-2), ["--repo", "a b/c'd"]);
  assert.deepEqual(scratch, [], "the scratch directory the wrapper made is gone");
});
