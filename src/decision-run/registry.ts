// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- imports the class modules in a directory it is handed; nothing here spawns a process or reaches the tracker.
/**
 * No declaring guard may import this file: its one `import()` is of a computed path, which the guards refuse in their import closure (`lib/walk-scope.ts`).
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { DecisionClass, ImportedClass, ModuleDefault, ReadErrorCode, Registry } from "./registry.types.ts";

const compareCodeUnits = (a: string, b: string): number => Number(a > b) - Number(a < b);

/** A class file that was refused, and the file's name: the caller serves the cause by its standing seat. */
export class DecisionClassError extends Error {
  readonly file: string;
  constructor(file: string, why: string) {
    super(`decision class refused: ${file}: ${why}`);
    this.name = "DecisionClassError";
    this.file = file;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isClassFile = (name: string): boolean => name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".types.ts") && !name.endsWith(".d.ts");

/**
 * Every class in `directory`, by cause. An absent directory is no classes. Files are imported in name order, so which file a duplicate is reported against
 * is the same on every machine. Throws {@link DecisionClassError} on the first file that cannot be a class. A refusal is what the caller's fall-back to the standing seat is for, since a half-registered class would be served by the wrong brief.
 * @param directory the directory of class files
 */
export async function loadClasses(directory: string): Promise<ReadonlyMap<string, DecisionClass>> {
  const registry: Registry = { classes: new Map(), fileOf: new Map() };
  for (const name of classFileNames(directory)) {
    const cls = await importClass(directory, name);
    register(registry, name, cls);
  }
  return registry.classes;
}

function classFileNames(directory: string): string[] {
  try {
    return readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isFile() && isClassFile(entry.name)).map((entry) => entry.name).toSorted(compareCodeUnits);
  } catch (error) {
    if ((error as ReadErrorCode)?.code === "ENOENT") return [];
    throw error;
  }
}

async function importClass(directory: string, name: string): Promise<DecisionClass> {
  const { exported } = await importDefaultExport(directory, name);
  const why = whyNotClass(exported);
  if (why !== null) throw new DecisionClassError(name, `its default export is not a DecisionClass: ${why}`);
  return exported as DecisionClass;
}

async function importDefaultExport(directory: string, name: string): Promise<ImportedClass> {
  try {
    return { exported: (await import(pathToFileURL(join(directory, name)).href) as ModuleDefault).default };
  } catch (error) {
    throw new DecisionClassError(name, `it could not be imported (${Error.isError(error) ? error.message : "not an Error"})`);
  }
}

function register({ classes, fileOf }: Registry, name: string, cls: DecisionClass): void {
  const first = fileOf.get(cls.cause);
  if (first !== undefined) throw new DecisionClassError(name, `the cause ${JSON.stringify(cls.cause)} is already served by ${first}`);
  fileOf.set(cls.cause, name);
  classes.set(cls.cause, cls);
}

/** Why `value` is not a {@link DecisionClass}, naming the field and never its content, or `null` when it is one. */
export function whyNotClass(value: unknown): string | null {
  if (!isRecord(value)) return "the export is not an object";
  if (typeof value.cause !== "string" || value.cause === "") return "`cause` is not a non-empty string";
  if (!isRecord(value.schema)) return "`schema` is not an object";
  if (!Array.isArray(value.allowed) || value.allowed.length === 0 || value.allowed.some((a) => typeof a !== "string")) return "`allowed` is not a non-empty array of strings";
  if (typeof value.buildQuestion !== "function") return "`buildQuestion` is not a function";
  if (value.tierQuestion !== undefined && typeof value.tierQuestion !== "function") return "`tierQuestion` is present and is not a function";
  if (typeof value.actionsFor !== "function") return "`actionsFor` is not a function";
  return null;
}
