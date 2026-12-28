import type { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import type { rowReviewSkillState } from "./row-review-skill.ts";
import type { ShippedDependencies } from "./shipped-unit-texts-and-declarations.ts";

/** A file of the row-review skill as it was read: its name, and the text it was read as, or null when it could not be read. */
export type RowReviewSkillText = { name: string; text: string | null; };

/** The seams the skill is installed with: the writer, the mode setter, the renamer and the logger, and whether an equal file is left alone. */
export type RowReviewSkillWriteSeams = { mkdir?: typeof mkdirSync; write?: typeof writeFileSync; chmod?: typeof chmodSync; rename?: typeof renameSync; out?: (line: string) => void; onlyChanged?: boolean; };

/** The options of the skill install: where it is read from and installed to, and the seams it is written with. */
export type RowReviewSkillInstallOptions = Parameters<typeof rowReviewSkillState>[0] & RowReviewSkillWriteSeams;

/** The place of the skill on the host: the host whose home holds it, and the directory a test may place it in. */
export type RowReviewPathSeams = ShippedDependencies & { skillDir?: string; };

/** The seams the installed skill is read with: the reader, the source directory and the skill directory a test may hand in. */
export type RowReviewStateSeams = ShippedDependencies & { read?: typeof readFileSync; source?: string; skillDir?: string; };

/** Whether the installed skill is the shipped one: its state, where it is, and the files that are missing or differ. */
export type RowReviewSkillState = {
  state: "CURRENT" | "STALE" | "NOT INSTALLED" | "SOURCE UNREADABLE";
  target: string;
  /** The files of the skill that are missing from the host or differ from the shipped ones. */
  differing: string[];
};

/** The seams one skill file is installed with: its reader, whether an equal file is left alone, the writer, mode setter, renamer and logger. */
export type SkillFileSeams = { read: typeof readFileSync; onlyChanged: boolean; mkdir: typeof mkdirSync; write: typeof writeFileSync; chmod: typeof chmodSync; rename: typeof renameSync; out: (line: string) => void; };
