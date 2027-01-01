/** The register, `instruction-enforcement.json` at a repository's root: what is said to enforce each rule. It proposes, and the audit verifies. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Entry, Register } from "./audit.types.ts";

export const REGISTER_FILE = "instruction-enforcement.json";

const isText = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";
const isEntry = (entry: Partial<Entry> | null): boolean => [entry?.id, entry?.source, entry?.quote, entry?.enforcer?.kind].every(isText);

/**
 * The repository's register, or null when it has none. One that cannot be parsed, or holds an entry without its id, source, quote or kind, throws.
 * @param root the repository's root
 */
export function readRegister(root: string): Register | null {
  const text = registerText(root);
  return text === null ? null : parseRegister(text);
}

function registerText(root: string): string | null {
  try {
    return readFileSync(join(root, REGISTER_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function parseRegister(text: string): Register {
  const register = JSON.parse(text) as Partial<Register>;
  if (!Array.isArray(register.entries)) throw new TypeError(`${REGISTER_FILE} has no "entries" list`);
  const broken = register.entries.findIndex((entry) => !isEntry(entry as Partial<Entry>));
  if (broken !== -1) throw new TypeError(`${REGISTER_FILE}: entry ${broken + 1} needs an id, a source, a quote and an enforcer kind`);
  const { briefs } = register;
  if (briefs !== undefined && ![briefs.renderer, briefs.writtenIn].every(isText)) throw new TypeError(`${REGISTER_FILE}: "briefs" needs a renderer and a writtenIn folder`);
  return register as Register;
}
