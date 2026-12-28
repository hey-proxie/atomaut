/** The lint refuses a comment that a program would have to read: `no-token:`, which excused a test from a check, `command:`, which described a program, and `requires:`, `slow-core:` and `writes:`, which said what a test needs. It refuses a comment that hides a report too, and neither lint run obeys one. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ESLint, type Linter } from "eslint";

import config from "../../../eslint.config.ts";
import typedConfig from "../../../eslint.types.config.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const RULE = "no-warning-comments";
/** The repository's own configuration, with every other rule left out, so a sample is judged by this one alone. */
const eslint = new ESLint({ cwd: ROOT, overrideConfigFile: true, overrideConfig: config as Linter.Config[], ruleFilter: ({ ruleId }) => ruleId === RULE });

/** Asserts that a comment opening with `word` and a colon is refused as a line, as a block and inside a longer block. */
async function assertRefused(word: string): Promise<void> {
  for (const comment of [`// ${word}: gh -- why`, `/** ${word}: gh -- why */`, `/**\n * ${word}: gh -- why\n */`]) {
    assert.equal(await refusals(`${comment}\nexport const one = 1;\n`), 1, comment);
  }
}

/**
 * How many comments of `text` the rule refuses, in a file at a path the lint covers.
 * @param text the file's text
 */
async function refusals(text: string): Promise<number> {
  const [result] = await eslint.lintText(text, { filePath: `${ROOT}src/sample.ts` });
  return result.messages.filter((message) => message.ruleId === RULE && message.severity === 2).length;
}

/**
 * Whether a lint run ignores the comments that turn rules off, for each path.
 * @param run the lint run's configuration
 * @param paths the source files to ask about, from the repository's root
 */
async function commentsBlockedIn(run: Linter.Config[], paths: string[]): Promise<Array<boolean | undefined>> {
  const lint = new ESLint({ cwd: ROOT, overrideConfigFile: true, overrideConfig: run });
  const settled = await Promise.all(paths.map((path) => lint.calculateConfigForFile(`${ROOT}${path}`)));
  return settled.map((settings) => settings?.linterOptions?.noInlineConfig);
}

test("a `no-token:` or `command:` comment is refused, as a line and in a block", async () => {
  for (const word of ["no-token", "command"]) await assertRefused(word);
});

test("a `requires:`, `slow-core:` or `writes:` comment is refused, as a line and in a block", async () => {
  for (const word of ["requires", "slow-core", "writes"]) await assertRefused(word);
});

test("a comment that only mentions one of the words is not", async () => {
  assert.equal(await refusals("// The command: see COMMAND_TABLE. It once read `no-token:`.\nexport const one = 1;\n"), 0);
});

test("a comment that hides a report of ESLint or TypeScript is refused", async () => {
  for (const comment of ["// eslint-disable-next-line no-console -- why", "/* eslint-disable */", "// @ts-ignore", "// @ts-expect-error -- why", "// @ts-nocheck"]) {
    assert.equal(await refusals(`${comment}\nexport const one = 1;\n`), 1, comment);
  }
});

test("neither lint run lets a comment turn a rule off, in any kind of source file", async () => {
  for (const run of [config, typedConfig]) {
    assert.deepEqual(await commentsBlockedIn(run as Linter.Config[], ["src/sample.ts", "ui/src/sample.tsx"]), [true, true]);
  }
});
