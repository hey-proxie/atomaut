/**
 * The row-review skill that `host:install` copies onto the agent host: where Codex reads it from, whether the installed copy is the shipped one, how it is installed, and the drift it reports.
 */
import { readFileSync, mkdirSync, writeFileSync, renameSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { homeHostConfig } from "../host/host-config.ts";
import { textOf, type ShippedDeps } from "./shipped-unit-texts-and-declarations.ts";
import { keepPrevious, textIfThere } from "./keep-previous.ts";
import { ROW_REVIEW_SKILL_FILES, ROW_REVIEW_SKILL_SOURCE, writeOwnedFile } from "./gh-wrapper-and-notes.ts";
import { type Finding } from "./host-drift-findings-and-notes.ts";

export type RowReviewSkillState = {
  state: "CURRENT" | "STALE" | "NOT INSTALLED" | "SOURCE UNREADABLE";
  target: string;
  /** The files of the skill that are missing from the host or differ from the shipped ones. */
  differing: string[];
};

type SkillFileSeams = { read: typeof readFileSync; onlyChanged: boolean; mkdir: typeof mkdirSync; write: typeof writeFileSync; chmod: typeof chmodSync; rename: typeof renameSync; out: (line: string) => void; };

/**
 * Install the skill: each file written ATOMICALLY (a temp file, then a rename, as every owned file is) into the directory THIS file decided, so the check and the
 * install cannot name two places. Refuses rather than writing an unreadable source. IDEMPOTENT: a file already equal is rewritten with the same bytes, or left alone with `onlyChanged`
 * (the org's own unattended pass, A11-354). A file it replaces is kept beside the new one as `<file>.bak-<stamp>`.
 * @param [deps]
 * @param deps.mkdir the mkdir
 * @param deps.write the write
 * @param deps.chmod the chmod
 * @param deps.rename the rename
 * @param deps.out the out
 * @param deps.onlyChanged IDEMPOTENT: a file already equal is rewritten with the same bytes, or left alone with `onlyChanged` (the org's own unattended pass, A11-354).
 * @returns the paths it wrote
 */
export function rowReviewSkillInstall({ mkdir = mkdirSync, write = writeFileSync, chmod = chmodSync, rename = renameSync, out = (text) => process.stdout.write(text), onlyChanged = false, ...where }: Parameters<typeof rowReviewSkillState>[0] & {
  mkdir?: typeof mkdirSync; write?: typeof writeFileSync; chmod?: typeof chmodSync; rename?: typeof renameSync; out?: (line: string) => void; onlyChanged?: boolean;
} = {}): string[] {
  const { read = readFileSync, source = ROW_REVIEW_SKILL_SOURCE } = where;
  const target = rowReviewSkillPath(where);
  const texts = ROW_REVIEW_SKILL_FILES.map((name) => ({ name, text: textOf(join(source, name), read) }));
  refuseUnreadableSkill(texts, source);
  return texts.flatMap(({ name, text }) => installSkillFile(join(target, name), text as string, { read, onlyChanged, mkdir, write, chmod, rename, out }));
}

/**
 * @param texts each shipped file of the skill, with the text it was read as, or null when it could not be read
 * @param source the directory the shipped files are read from
 */
function refuseUnreadableSkill(texts: { name: string; text: string | null; }[], source: string): void {
  const unreadable = texts.filter((file) => file.text === null).map((file) => file.name);
  if (unreadable.length > 0) throw new Error(`cannot install the row-review skill: ${unreadable.join(", ")} of ${source} could not be read`);
}

/**
 * Writes one shipped file of the skill to `path`, keeping the copy it replaces, and says what it did.
 * @param path where the file goes
 * @param text the shipped text
 * @param seams the seams the file is read, written and said with, and whether an equal file is left alone
 */
function installSkillFile(path: string, text: string, seams: SkillFileSeams): string[] {
  const { read, onlyChanged, mkdir, write, chmod, rename, out } = seams;
  const previous = textIfThere(path, read);
  if (onlyChanged && previous === text) return [];
  writeOwnedFile({ target: path, mode: 0o644, text, mkdir, write, chmod, rename });
  keepPrevious(path, { previous, next: text }, { read, write, mode: 0o644, out: (line) => out(`${line}\n`) });
  out(`installed ${path}\n`);
  return [path];
}

/**
 * Where Codex reads the skill from: `<home>/.codex/skills/row-review`, under the host's home as `codexTrustDrift` reads `~/.codex/config.toml`. `skillDir` places it elsewhere (a test's).
 * @param deps the host whose home holds the skill, and an optional `skillDir`
 */
export function rowReviewSkillPath(deps: ShippedDeps & { skillDir?: string; } = {}): string {
  return deps.skillDir ?? join((deps.host ?? homeHostConfig()).home, ".codex", "skills", "row-review");
}

/**
 * Is the installed skill the shipped one. `SOURCE UNREADABLE` is not `STALE`: two unreadable files must not compare equal (the door's rule). `NOT INSTALLED` is every
 * file absent; some absent and some present is `STALE`, because a half-installed skill is one Codex loads without its licence or without its body.
 * @param deps the host, and the source and skill directory a test may hand in
 */
export function rowReviewSkillState(deps: ShippedDeps & { read?: typeof readFileSync; source?: string; skillDir?: string; } = {}): RowReviewSkillState {
  const { read = readFileSync, source = ROW_REVIEW_SKILL_SOURCE } = deps;
  const target = rowReviewSkillPath(deps);
  const shipped = ROW_REVIEW_SKILL_FILES.map((name) => ({ name, shipped: textOf(join(source, name), read), installed: textOf(join(target, name), read) }));
  const unreadable = shipped.filter((file) => file.shipped === null).map((file) => file.name);
  if (unreadable.length > 0) return { state: "SOURCE UNREADABLE", target, differing: unreadable };
  const differing = shipped.filter((file) => file.installed !== file.shipped).map((file) => file.name);
  const state = differing.length === 0 ? "CURRENT" : shipped.every((file) => file.installed === null) ? "NOT INSTALLED" : "STALE";
  return { state, target, differing };
}

/**
 * The skill against the repository's: nothing when CURRENT. `host:install` copies it, so the remedy line is honest here.
 * @param deps the host and the skill directory, as `rowReviewSkillState` reads them
 */
export function rowReviewSkillDrift(deps: Parameters<typeof rowReviewSkillState>[0] = {}): Finding[] {
  const { state, target, differing } = rowReviewSkillState(deps);
  if (state === "CURRENT") return [];
  const detail = {
    "SOURCE UNREADABLE": `the repository's src/skills/row-review/ file(s) ${differing.join(", ")} could not be read, so the installed skill cannot be compared to it.`,
    "NOT INSTALLED": `the repository ships the reviewer's row-review skill and this host has none at ${target}: an order that names it cannot run it. \`host:install\` copies it.`,
    STALE: `${differing.join(", ")} at ${target} is missing or is not the shipped copy: the reviewer reviews with a skill that was not the one reviewed and tested. \`host:install\` copies it.`,
  }[state];
  return [{ unit: target, problem: `row-review skill ${state}`, detail }];
}
