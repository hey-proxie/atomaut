/**
 * `npm run typecheck` refuses the TypeScript syntax Node cannot run: Node only removes the types, so an `enum` or a constructor's `private x` stops the program when the file is loaded.
 * The project's own `tsconfig.json` is read here, so removing `erasableSyntaxOnly` from it fails this test.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the compiler reads `tsconfig.json` and sample source held in memory; nothing is spawned or written
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SAMPLE = join(ROOT, "src", "sample-held-in-memory.ts");

/** TypeScript's code for "This syntax is not allowed when 'erasableSyntaxOnly' is enabled." */
const NOT_ERASABLE = 1294;

/**
 * The codes of the errors the type check gives `source`, under the project's own options.
 * @param source the text of a TypeScript file
 */
function errorsIn(source: string): number[] {
  const options = projectOptions();
  const host = ts.createCompilerHost(options);
  const readReal = host.getSourceFile;
  host.getSourceFile = (name, ...rest) => (name === SAMPLE ? ts.createSourceFile(name, source, ts.ScriptTarget.ES2023) : readReal(name, ...rest));
  return ts.getPreEmitDiagnostics(ts.createProgram([SAMPLE], options, host)).map(({ code }) => code);
}

/** The compiler options `npm run typecheck` runs with. */
function projectOptions(): ts.CompilerOptions {
  const { config, error } = ts.readConfigFile(join(ROOT, "tsconfig.json"), ts.sys.readFile);
  assert.equal(error, undefined, "tsconfig.json is read");
  return ts.convertCompilerOptionsFromJson(config.compilerOptions, ROOT).options;
}

test("the type check refuses an enum, which Node cannot run by removing types", () => {
  assert.deepEqual(errorsIn("export enum Colour { Red }\n"), [NOT_ERASABLE]);
});

test("the type check refuses a field declared in a constructor's parameters", () => {
  assert.deepEqual(errorsIn("export class Held { constructor(readonly name: string) {} }\n"), [NOT_ERASABLE]);
});

test("the same class with its field declared and assigned passes, so it is the syntax that is refused", () => {
  assert.deepEqual(errorsIn("export class Held { readonly name: string; constructor(name: string) { this.name = name; } }\n"), []);
});
