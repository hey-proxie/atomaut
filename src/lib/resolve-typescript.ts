/**
 * Imports nothing from the project-config chain, on purpose: reading `typescript` must never read, or be refused by, a project declaration.
 */
import { createRequire } from "node:module";
import { join } from "node:path";

export type TypeScript = typeof import("typescript");

/**
 * A caller that falls back to a full-text scan charges a `runsRoot()` sentence in a string as a corpus read, so a refusal must say it came from that fallback. A `null` with its reason beside it cannot be mistaken for "no parser needed".
 */
export type TypescriptResolution = { typescript: TypeScript; rejected: null; } | { typescript: null; rejected: string; };

export function tryResolveTypescript(where: { from?: string; } = {}): TypescriptResolution {
  try {
    return { typescript: resolveTypescript(where), rejected: null };
  } catch (error) {
    return { typescript: null, rejected: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The project's own `typescript` is read first, since the tool parses the project's code. The tool's own tree is second: a project that did not install the peer gets pnpm's auto-installed copy there, and an installed tool finds it beside itself. `lib/tree-wide-guard.ts` holds a checked copy of that lookup, so change the two together.
 * @param where where the parser is looked for
 * @param where.from the project's directory, which is the directory the command runs in by default
 * @throws {Error} naming each place it looked and why it was rejected, when none holds a `typescript` with the JS compiler API
 */
export function resolveTypescript({ from = process.cwd() }: { from?: string; } = {}): TypeScript {
  const failures: Error[] = [];
  for (const place of placesToLook(from)) {
    const tried = loadFrom(place);
    if (tried instanceof Error) failures.push(tried);
    else return tried;
  }
  throw new Error(`\`typescript\` with the JS compiler API is a peer dependency of atomaut and none was usable: add it with \`pnpm add -D typescript\` (5 or 6). Rejected: ${failures.map((failure) => failure.message).join("; ")}`,
    { cause: new AggregateError(failures, "each place `typescript` was looked for") });
}

function placesToLook(from: string): { name: string; load: NodeJS.Require }[] {
  return [
    { name: `the project (\`${from}\`)`, load: createRequire(join(from, "noop.cjs")) },
    { name: "the tool's own tree", load: createRequire(import.meta.url) },
  ];
}

function loadFrom({ name, load }: { name: string; load: NodeJS.Require }): TypeScript | Error {
  try {
    const candidate = load("typescript");
    return exposesCompilerApi(candidate) ? candidate : new Error(`${name}: \`${load.resolve("typescript")}\` loads but has no JS compiler API (\`ScriptTarget\`, \`createSourceFile\`), as in TypeScript 7`);
  } catch (cause) {
    return new Error(`${name}: ${cause instanceof Error ? cause.message.split("\n")[0] : String(cause)}`, { cause });
  }
}

/**
 * TypeScript 7 loads but has no JS compiler API, so a project on 7.x falls through to the tool's own copy instead of crashing at first use. Each member is checked by the type it is used as, since a bare object for `ScriptTarget` would pass while `ScriptTarget.Latest` was still `undefined`.
 * @param candidate the module a `typescript` load returned, not yet known to be the compiler
 */
function exposesCompilerApi(candidate: unknown): candidate is TypeScript {
  const api = candidate as Partial<TypeScript> | null | undefined;
  return typeof api?.createSourceFile === "function" && typeof api?.forEachChild === "function" && typeof api?.ScriptTarget?.Latest === "number";
}
