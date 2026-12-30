/**
 * The reviewer the eval measures: its model, its effort and the skill it is given.
 *
 * THE SKILL UNDER TEST IS THE CHECKOUT'S (`installSkill`), copied into each reviewed tree.
 *
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { TOOL_ROOT } from "../../install/paths.ts";
import { toolEntryOf } from "../../install/tool-copy/tool-versions.ts";

/** The reviewer's own model and effort (`cause-declaration/pull-request-causes.ts`, `draft-awaiting-verdict`): the eval measures the reviewer, not another model. */
export const REVIEWER_MODEL = "gpt-5.6-luna";

export const REVIEWER_EFFORT = "medium";

/** Through `current` on an installed tool, since a review outlives the version folder its command started in (HEY-597). The skill AS THE REPOSITORY SHIPS IT, which the eval puts in the reviewed tree's `.agents/skills/` (Codex reads a project's skills there, probed 2026-10-13), so the proof is of the file in this checkout and never of whichever copy `host:install` last wrote. */
export const SKILL_SOURCE = `${join(toolEntryOf(TOOL_ROOT), "src", "skills", "row-review")}/`;

const SKILL_FILES = ["SKILL.md", "LICENSE"];

/**
 * Put the shipped skill under `<tree>/.agents/skills/row-review/`. Throws when a file of it cannot be copied, so an eval never runs without the skill it claims to prove.
 * @param tree the checkout the skill is put in
 * @param source the folder the skill is copied from
 */
export function installSkill(tree: string, source: string = SKILL_SOURCE): string {
  const target = join(tree, ".agents", "skills", "row-review");
  mkdirSync(target, { recursive: true });
  for (const name of SKILL_FILES) copyFileSync(join(source, name), join(target, name));
  return target;
}
