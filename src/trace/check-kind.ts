/**
 * Which check a command head runs. A module of its own because the reader of a transcript (`command-head.ts`) and the report (`check-time.ts`) ask the same question.
 */
export const CHECK_KINDS = ["check-changed", "test", "lint", "typecheck"] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];

const SCRIPT_KINDS = new Map<string, CheckKind>([
  ["check:changed", "check-changed"], ["test", "test"], ["ui:test", "test"], ["lint", "lint"], ["typecheck", "typecheck"], ["ui:typecheck", "typecheck"],
]);
const PROGRAM_KINDS = new Map<string, CheckKind>([["rstest", "test"], ["vitest", "test"], ["eslint", "lint"], ["tsc", "typecheck"]]);

/**
 * The kind of check a command head runs, `null` when it runs none.
 * @param head one of a turn's `toolCall.commands`
 */
export function checkKindOf(head: string): CheckKind | null {
  const [first, ...rest] = head.split(" ");
  if (first === "pnpm" || first === "npm") return packageKindOf(first, rest);
  const program = first === "npx" ? rest.find((word) => !word.startsWith("-")) : first;
  return PROGRAM_KINDS.get(program ?? "") ?? null;
}

/** What `manager` runs, given its `verb` and `operand`: `pnpm` runs a program by its bare name as well as a script, `npm` does not. */
function packageKindOf(manager: "pnpm" | "npm", [verb, operand]: string[]): CheckKind | null {
  if (verb === "exec") return PROGRAM_KINDS.get(operand) ?? null;
  const script = verb === "run" ? operand : verb;
  return SCRIPT_KINDS.get(script) ?? (manager === "pnpm" ? PROGRAM_KINDS.get(script) : undefined) ?? null;
}
