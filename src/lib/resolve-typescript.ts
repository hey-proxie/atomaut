/**
 * Imports nothing from the project-config chain, on purpose: reading `typescript` must never read, or be refused by, a project declaration.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import type { LookupPlace, TypeScript, TypescriptLookup, TypescriptResolution } from "./resolve-typescript.types.ts";

export function tryResolveTypescript(where: TypescriptLookup = {}): TypescriptResolution {
  try {
    return { typescript: resolveTypescript(where), rejected: null };
  } catch (error) {
    return { typescript: null, rejected: Error.isError(error) ? error.message : String(error) };
  }
}

/**
 * The project's own `typescript` is read first, since the tool parses the project's code. The tool's own tree is second: a project without one gets the copy the tool is installed with, beside itself. `lib/tree-wide-guard.ts` holds a checked copy of that lookup, so change the two together.
 * @param where where the parser is looked for
 * @param where.from the project's directory, which is the directory the command runs in by default
 * @throws {Error} naming each place it looked and why it was rejected, when none holds a `typescript` with the JS compiler API
 */
export function resolveTypescript({ from = process.cwd() }: TypescriptLookup = {}): TypeScript {
  const failures: Error[] = [];
  for (const place of placesToLook(from)) {
    const tried = loadFrom(place);
    if (Error.isError(tried)) failures.push(tried);
    else return tried;
  }
  throw new Error(`no \`typescript\` with the JS compiler API was usable: add it with \`pnpm add -D typescript\` (5 or 6). Rejected: ${failures.map((failure) => failure.message).join("; ")}`,
    { cause: new AggregateError(failures, "each place `typescript` was looked for") });
}

function placesToLook(from: string): LookupPlace[] {
  return [
    { name: `the project (\`${from}\`)`, load: createRequire(join(from, "noop.cjs")) },
    { name: "the tool's own tree", load: createRequire(import.meta.url) },
  ];
}

function loadFrom({ name, load }: LookupPlace): TypeScript | Error {
  try {
    const candidate = load("typescript");
    return hasCompilerApi(candidate) ? candidate : new Error(`${name}: \`${load.resolve("typescript")}\` loads but has no JS compiler API (\`ScriptTarget\`, \`createSourceFile\`), as in TypeScript 7`);
  } catch (error) {
    return new Error(`${name}: ${Error.isError(error) ? error.message.split("\n", 1)[0] : String(error)}`, { cause: error });
  }
}

/**
 * TypeScript 7 loads but has no JS compiler API, so a project on 7.x falls through to the tool's own copy instead of crashing at first use. Each member is checked by the type it is used as, since a bare object for `ScriptTarget` would pass while `ScriptTarget.Latest` was still `undefined`.
 * @param candidate the module a `typescript` load returned, not yet known to be the compiler
 */
function hasCompilerApi(candidate: unknown): candidate is TypeScript {
  const api = candidate as Partial<TypeScript> | null | undefined;
  return typeof api?.createSourceFile === "function" && typeof api?.forEachChild === "function" && typeof api?.ScriptTarget?.Latest === "number";
}
