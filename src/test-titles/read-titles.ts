/**
 * The test titles one source file holds (HEY-356), read with the TypeScript parser, so a `test("…")` inside a string or a comment is not one.
 * A test is a call of a name of `TITLE_CALLS`, or of an import alias of `test` or `it`. `describe` is only a container: the whole file is walked, and its own title is not counted.
 */
import ts from "typescript";

/** The names whose call registers a test. */
export const TITLE_CALLS: readonly string[] = ["test", "it", "testEach", "testEachWith", "testInProject"];

const MODIFIABLE: readonly string[] = ["test", "it"];
const MODIFIERS: readonly string[] = ["skip", "only", "todo", "each"];

/** One registered test: `text` is its title when `plain`, and otherwise the source text that makes the title, with whitespace collapsed. */
export type Title = Readonly<{ path: string; text: string; plain: boolean }>;

/** The names of one file: every name that registers a test, and those of them that take a modifier such as `.skip`. */
type Names = Readonly<{ calls: ReadonlySet<string>; modifiable: ReadonlySet<string> }>;

/**
 * Every test title of a file, in the order the file writes them. PURE.
 * @param path the file's path, whose extension says how it is parsed
 * @param source the file's text
 * @returns one entry for each registering call
 */
export function readTitles(path: string, source: string): Title[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const names = namesOf(file);
  const titles: Title[] = [];
  const visit = (node: ts.Node): void => {
    const argument = ts.isCallExpression(node) ? titleArgumentOf(node, names) : undefined;
    if (argument !== undefined) titles.push(titleOf(path, argument, file));
    ts.forEachChild(node, visit);
  };
  visit(file);
  return titles;
}

/**
 * The registering names of a file, with what it imports `test` and `it` as (`import { test as nodeTest }`).
 * @param file the parsed file
 * @returns the names
 */
function namesOf(file: ts.SourceFile): Names {
  const aliases = file.statements
    .flatMap((statement) => (ts.isImportDeclaration(statement) ? importedElementsOf(statement) : []))
    .filter((element) => element.propertyName !== undefined && MODIFIABLE.includes(element.propertyName.text))
    .map((element) => element.name.text);
  return { calls: new Set([...TITLE_CALLS, ...aliases]), modifiable: new Set([...MODIFIABLE, ...aliases]) };
}

/**
 * The names an import declaration takes by `{ … }`.
 * @param declaration the import
 * @returns its named elements
 */
function importedElementsOf(declaration: ts.ImportDeclaration): readonly ts.ImportSpecifier[] {
  const bindings = declaration.importClause?.namedBindings;
  return bindings !== undefined && ts.isNamedImports(bindings) ? bindings.elements : [];
}

/**
 * The expression that titles the test a call registers, or `undefined` when the call registers none.
 * @param call a call expression anywhere in the file
 * @param names the file's registering names
 * @returns the first argument, or the `title` property of `testEachWith`'s object
 */
function titleArgumentOf(call: ts.CallExpression, names: Names): ts.Expression | undefined {
  const name = registeringNameOf(call.expression, names);
  const [first] = call.arguments;
  if (name === undefined || first === undefined) return undefined;
  return name === "testEachWith" ? titlePropertyOf(first) ?? first : first;
}

/**
 * The registering name a callee stands for: `test`, `test.skip`, or `it.each(cases)`. A property of anything else, such as `/x/.test`, is none.
 * @param callee what is called
 * @param names the file's registering names
 * @returns the name, or `undefined`
 */
function registeringNameOf(callee: ts.Expression, names: Names): string | undefined {
  if (ts.isIdentifier(callee)) return names.calls.has(callee.text) ? callee.text : undefined;
  if (ts.isCallExpression(callee)) return isEach(callee.expression) ? modifiedNameOf(callee.expression, names) : undefined;
  return isEach(callee) ? undefined : modifiedNameOf(callee, names);
}

const isEach = (expression: ts.Expression): boolean => ts.isPropertyAccessExpression(expression) && expression.name.text === "each";

/**
 * `test` for `test.skip` and `it` for `it.each`; `undefined` for anything that is not a modifier of a registering name.
 * @param expression the property access
 * @param names the file's registering names
 * @returns the name before the modifier
 */
function modifiedNameOf(expression: ts.Expression, names: Names): string | undefined {
  if (!ts.isPropertyAccessExpression(expression) || !MODIFIERS.includes(expression.name.text)) return undefined;
  const base = expression.expression;
  return ts.isIdentifier(base) && names.modifiable.has(base.text) ? base.text : undefined;
}

/**
 * The value of the `title` property of an object literal, shorthand included.
 * @param argument the argument of `testEachWith`
 * @returns the value, or `undefined` when the argument states no `title`
 */
function titlePropertyOf(argument: ts.Expression): ts.Expression | undefined {
  const property = ts.isObjectLiteralExpression(argument) ? argument.properties.find(isNamedTitle) : undefined;
  if (property === undefined) return undefined;
  if (ts.isPropertyAssignment(property)) return property.initializer;
  return ts.isShorthandPropertyAssignment(property) ? property.name : undefined;
}

const isNamedTitle = (property: ts.ObjectLiteralElementLike): boolean => property.name !== undefined && ts.isIdentifier(property.name) && property.name.text === "title";

/**
 * The entry for one title expression.
 * @param path the file that holds it
 * @param argument the expression
 * @param file the parsed file, for the source text
 * @returns the title, plain or not
 */
function titleOf(path: string, argument: ts.Expression, file: ts.SourceFile): Title {
  const plain = plainTextOf(argument);
  return plain === undefined ? { path, text: argument.getText(file).replace(/\s+/g, " "), plain: false } : { path, text: plain, plain: true };
}

/**
 * The string an expression writes out: a literal, a template with no substitution, or those joined with `+`.
 * @param expression the title expression
 * @returns the string, or `undefined` when only a run would know it
 */
function plainTextOf(expression: ts.Expression): string | undefined {
  if (ts.isStringLiteralLike(expression)) return expression.text;
  if (ts.isParenthesizedExpression(expression)) return plainTextOf(expression.expression);
  if (!ts.isBinaryExpression(expression) || expression.operatorToken.kind !== ts.SyntaxKind.PlusToken) return undefined;
  const left = plainTextOf(expression.left);
  const right = plainTextOf(expression.right);
  return left === undefined || right === undefined ? undefined : left + right;
}
