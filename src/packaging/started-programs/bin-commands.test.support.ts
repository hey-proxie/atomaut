/** Test support: what `bin-commands.test.ts` and its end-to-end file ask of a refusal, and the voice project they check. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProgramRun } from "./bin-commands.types.ts";

export const REFUSED = 2;

/**
 * The run refused, said why in `pattern`'s words, listed the commands and ran nothing.
 * @param run what `atomaut` showed
 * @param run.status its exit code
 * @param run.stdout what it wrote to stdout
 * @param run.stderr what it wrote to stderr
 * @param pattern the reason it must give
 */
export function assertRefusesAndListsCommands(run: ProgramRun, pattern: RegExp): void {
  assert.equal(run.status, REFUSED, run.stderr);
  assert.match(run.stderr, pattern);
  for (const command of ["row-file", "pr:open", "board:settle"]) assert.ok(run.stderr.includes(`\n  ${command} `), `${command} is not listed:\n${run.stderr}`);
  assert.equal(run.stdout, "", "a refusal ran something");
}

/**
 * Makes `project` a project whose `messaging` key names the voice and nothing else.
 * @param project the project's directory
 */
export function declareVoice(project: string): void {
  mkdirSync(join(project, ".agent-org"));
  writeFileSync(join(project, ".agent-org", "project.json"), JSON.stringify({ messaging: { provider: "voice" } }));
}
