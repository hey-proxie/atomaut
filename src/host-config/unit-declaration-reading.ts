/**
 * How the units part of a project's declaration is read (`units`: the prefix of its unit names, the board-report workflow, and the unit files it keeps) and its `beforeTick` command, which is refused when it is not one command.
 * A leaf: it imports the project's declaration paths from `project-config.ts` and the field readers of `declaration-fields.ts`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { HOME_SETTINGS, PROJECT_DECLARATION_PATH } from "../project/project-config.ts";
import { HostConfigRefusalError, parseDeclarationJson, readDeclaration, requiredList, requiredObject, requiredString } from "./declaration-fields.ts";
import type { ReadDeclarationFile } from "./declaration-fields.types.ts";
import type { UnitsDeclaration } from "./unit-declaration-reading.types.ts";

/**
 * @param root the project's settings root
 * @param read the function that reads the declaration's text
 */
export function readUnitsDeclaration(root: string = HOME_SETTINGS, read: ReadDeclarationFile = readFileSync): Readonly<UnitsDeclaration> {
  return readDeclaration(join(root, PROJECT_DECLARATION_PATH), read, parseUnitsDeclaration);
}

/**
 * The `units` block of a project's declaration: the prefix its unit names carry, the workflow the tool's board-report unit
 * dispatches, and `own` -- the unit files the PROJECT keeps in `.agent-org/units/` (decision 9's partition). Read HERE and not in `project-config.ts` because this is the only reader of these two fields, and that module is
 * imported by 31 files that need neither.
 * @param text the declaration's JSON text
 * @param source where the text came from, for refusals
 */
export function parseUnitsDeclaration(text: string, source: string = PROJECT_DECLARATION_PATH): Readonly<UnitsDeclaration> {
  const units = requiredObject(requiredObject(parseDeclarationJson(text, source), "(file)", source).units, "units", source);
  const prefix = readUnitsPrefix(units, source);
  const boardReportWorkflow = readBoardReportWorkflow(units, source);
  const own = readOwnUnits(units, source);
  return Object.freeze({ prefix, boardReportWorkflow, own });
}

/**
 * @param units the `units` block
 * @param source the file the value came from
 * @returns the prefix of the project's unit names, which must be a unit-name prefix
 */
function readUnitsPrefix(units: Record<string, unknown>, source: string): string {
  const prefix = requiredString({ from: units, name: "prefix", at: "units.", source });
  if (!/^[A-Za-z0-9._-]+$/.test(prefix)) {
    throw new HostConfigRefusalError("units.prefix", `it must be a non-empty unit-name prefix, not ${JSON.stringify(prefix)}`, { source });
  }
  return prefix;
}

/**
 * @param units the `units` block
 * @param source the file the value came from
 * @returns the workflow the board-report unit dispatches, which is never empty
 */
function readBoardReportWorkflow(units: Record<string, unknown>, source: string): string {
  const boardReportWorkflow = requiredString({ from: units, name: "boardReportWorkflow", at: "units.", source });
  if (boardReportWorkflow === "") throw new HostConfigRefusalError("units.boardReportWorkflow", "it is empty", { source });
  return boardReportWorkflow;
}

/**
 * @param units the `units` block
 * @param source the file the value came from
 * @returns the unit files the project keeps, each a `.service` or a `.timer`
 */
function readOwnUnits(units: Record<string, unknown>, source: string): string[] {
  return requiredList({ from: units, name: "own", at: "units.", source }).map((name, index) => {
    if (typeof name !== "string" || !/\.(service|timer)$/.test(name)) {
      throw new HostConfigRefusalError(`units.own[${index}]`, `it must be the file name of a .service or .timer, not ${JSON.stringify(name)}`, { source });
    }
    return name;
  });
}

/**
 * A `beforeTick` is run as one argument vector, with no shell, so it is a COMMAND and not a shell line: the characters
 * systemd reinterprets, which a unit once ran it through (`%` specifiers, `$` expansion, `;` command separators, `\` and quotes) and the ones that only a shell
 * would honour (`|&<>` and a backtick) are REFUSED, because a line that looks like a pipeline and runs as arguments to its first word is
 * a defect that fails silently at 2 a.m.
 */
const NOT_A_COMMAND = /[\n\r%$;\\"'`|&<>]/;

/**
 * @param settings the project's settings root
 * @param read the function that reads the file's text
 */
export function readBeforeTick(settings: string, read: ReadDeclarationFile = readFileSync): string | null {
  return readDeclaration(join(settings, PROJECT_DECLARATION_PATH), read, parseBeforeTick);
}

/**
 * The command a project asks the board to run when its checkout is behind, from its declaration -- `pnpm run primary:update` for a11ign, so its
 * primary keeps moving now the tool no longer lives in it (ADR 0040, decision 3). ABSENT reads as `null` (a project may need none),
 * and a present value that is not a command is refused naming the field. PURE: the text is handed in.
 * @param text the declaration's JSON text
 * @param source where the text came from, for refusals
 * @returns the command, or null when the declaration has none
 */
export function parseBeforeTick(text: string, source: string = PROJECT_DECLARATION_PATH): string | null {
  const declaration = requiredObject(parseDeclarationJson(text, source), "(file)", source);
  if (!Object.hasOwn(declaration, "beforeTick")) return null;
  const command = requiredString({ from: declaration, name: "beforeTick", at: "", source });
  if (command === "" || command.trim() !== command || NOT_A_COMMAND.test(command)) {
    throw new HostConfigRefusalError("beforeTick", `it must be one command with no shell syntax and no systemd specifier, not ${JSON.stringify(command)}`, { source });
  }
  return command;
}
