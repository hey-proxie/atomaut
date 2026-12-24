/**
 * The test titles one source file holds (HEY-356), read with the TypeScript parser, so a `test("…")` inside a string or a comment is not one.
 * A test is a call of a name of `TITLE_CALLS`, of an import alias of `test` or `it`, or of a wrapper: a function that titles a test with its first parameter, declared in the file or imported by name from a relative path. `describe` is only a container: the whole file is walked, and its own title is not counted.
 */
import { posix } from "node:path";
import ts from "typescript";

/** The names whose call registers a test. */
export const TITLE_CALLS: readonly string[] = ["test", "it", "testEach", "testEachWith", "testInProject"];

const MODIFIABLE: readonly string[] = ["test", "it"];
const MODIFIERS: readonly string[] = ["skip", "only", "todo", "concurrent", "fails"];
const FACTORIES: readonly string[] = ["each", "skipIf", "runIf"];

/** One registered test: `text` is its title when `plain`, and otherwise the source text that makes the title, with whitespace collapsed. */
export type Title = Readonly<{ path: string; text: string; plain: boolean }>;

/** The names of one file: every name that registers a test, and those of them that take a modifier such as `.skip`. */
type Names = Readonly<{ calls: ReadonlySet<string>; modifiable: ReadonlySet<string> }>;

/** A name a file imports from a relative path: the file it names (`target`), the name it has there, and the name it takes here. */
export type Import = Readonly<{ target: string; name: string; local: string }>;

/**
 * One file, parsed once for everything that is read from it. Doc comments are not parsed: nothing here reads them. PURE.
 * @param path the file's path, whose extension says how it is parsed
 * @param source the file's text
 * @returns the parsed file
 */
export function parseSource(path: string, source: string): ts.SourceFile {
  const options = { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone };
  return ts.createSourceFile(path, source, options, false, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/**
 * Every test title of a file, in the order the file writes them. PURE.
 * @param file the parsed file
 * @param importedWrappers the names under which the file imports another file's wrappers
 * @returns one entry for each registering call
 */
export function readTitles(file: ts.SourceFile, importedWrappers: readonly string[] = []): Title[] {
  const imported = importedNamesOf(file);
  const nodes = nodesOf(file);
  const names = { ...imported, calls: new Set([...imported.calls, ...importedWrappers, ...wrappersAmong(nodes, imported)]) };
  return nodes.flatMap((node) => {
    const argument = titleArgumentOf(node, names);
    return argument === undefined ? [] : [titleOf(argument, file)];
  });
}

/**
 * The wrappers a file declares. PURE.
 * @param file the parsed file
 * @returns their names
 */
export function wrappersOf(file: ts.SourceFile): string[] {
  return wrappersAmong(nodesOf(file), importedNamesOf(file));
}

/**
 * The names a file imports by `{ … }` from a relative path. PURE.
 * @param file the parsed file, whose path the specifiers are relative to
 * @returns one entry for each name
 */
export function relativeImportsOf(file: ts.SourceFile): Import[] {
  return file.statements.filter(ts.isImportDeclaration).flatMap((declaration) => {
    const specifier = specifierOf(declaration);
    if (!specifier.startsWith(".")) return [];
    const target = posix.join(posix.dirname(file.fileName), specifier);
    return importedElementsOf(declaration).map((element) => ({ target, name: (element.propertyName ?? element.name).text, local: element.name.text }));
  });
}

const specifierOf = (declaration: ts.ImportDeclaration): string => (declaration.moduleSpecifier as ts.StringLiteral).text;

const wrappersAmong = (nodes: readonly ts.Node[], names: Names): string[] => nodes.flatMap((node) => wrapperNameOf(node, names) ?? []);

/**
 * A node and everything under it, in the order the file writes them.
 * @param root the node to walk
 * @returns the nodes
 */
function nodesOf(root: ts.Node): ts.Node[] {
  const nodes: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    nodes.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return nodes;
}

/**
 * The registering names a file starts with, and what it imports them as (`import { test as nodeTest }`, `import nodeTest from "node:test"`).
 * @param file the parsed file
 * @returns the names
 */
function importedNamesOf(file: ts.SourceFile): Names {
  const imports = file.statements.filter(ts.isImportDeclaration);
  const named = imports.flatMap(importedElementsOf).filter((element) => element.propertyName !== undefined && MODIFIABLE.includes(element.propertyName.text));
  const defaults = imports.filter((declaration) => specifierOf(declaration) === "node:test").flatMap((declaration) => declaration.importClause?.name ?? []);
  const aliases = [...named.map((element) => element.name), ...defaults].map((name) => name.text);
  return { calls: new Set([...TITLE_CALLS, ...aliases]), modifiable: new Set([...MODIFIABLE, ...aliases]) };
}

/**
 * The name of the wrapper a node declares: a function, or a `const` holding one, that titles a test with its first parameter.
 * @param node any node of the file
 * @param names the file's registering names
 * @returns the wrapper's name, or `undefined`
 */
function wrapperNameOf(node: ts.Node, names: Names): string | undefined {
  const [name, declared] = ts.isVariableDeclaration(node) ? [node.name, node.initializer] : [ts.isFunctionDeclaration(node) ? node.name : undefined, node];
  if (name === undefined || !ts.isIdentifier(name)) return undefined;
  const parameter = firstParameterOf(declared);
  return declared !== undefined && parameter !== undefined && usesInTitle(declared, parameter, names) ? name.text : undefined;
}

function firstParameterOf(declared: ts.Node | undefined): string | undefined {
  const parameter = declared !== undefined && ts.isFunctionLike(declared) ? declared.parameters[0]?.name : undefined;
  return parameter !== undefined && ts.isIdentifier(parameter) ? parameter.text : undefined;
}

/**
 * Whether a registering call under `body` has `parameter` in its title.
 * @param body the function
 * @param parameter the name looked for
 * @param names the file's registering names
 * @returns true when one does
 */
function usesInTitle(body: ts.Node, parameter: string, names: Names): boolean {
  return nodesOf(body).some((node) => {
    const argument = titleArgumentOf(node, names);
    return argument !== undefined && nodesOf(argument).some((part) => ts.isIdentifier(part) && part.text === parameter);
  });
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
 * @param node any node of the file
 * @param names the file's registering names
 * @returns the first argument, or the `title` property of `testEachWith`'s object
 */
function titleArgumentOf(node: ts.Node, names: Names): ts.Expression | undefined {
  if (!ts.isCallExpression(node)) return undefined;
  const name = registeringNameOf(node.expression, names);
  const [first] = node.arguments;
  if (name === undefined || first === undefined) return undefined;
  return name === "testEachWith" ? titlePropertyOf(first) ?? first : first;
}

/**
 * The registering name a callee stands for: `test`, `test.skip`, `it.each(cases)` or `test.skip.skipIf(x)`. A property of anything else, such as `/x/.test`, is none.
 * @param callee what is called
 * @param names the file's registering names
 * @returns the name, or `undefined`
 */
function registeringNameOf(callee: ts.Expression, names: Names): string | undefined {
  if (ts.isIdentifier(callee)) return names.calls.has(callee.text) ? callee.text : undefined;
  const modified = factoryTargetOf(callee) ?? targetOf(callee, MODIFIERS);
  return modified === undefined ? undefined : modifiableNameOf(modified, names);
}

/**
 * What a table or condition is applied to: `it` of `it.each(cases)`, of ``it.each`table` `` and of `it.skipIf(x)`.
 * @param callee what is called
 * @returns the expression before the factory, or `undefined` when `callee` applies none
 */
function factoryTargetOf(callee: ts.Expression): ts.Expression | undefined {
  if (ts.isCallExpression(callee)) return targetOf(callee.expression, FACTORIES);
  return ts.isTaggedTemplateExpression(callee) ? targetOf(callee.tag, FACTORIES) : undefined;
}

const targetOf = (expression: ts.Expression, properties: readonly string[]): ts.Expression | undefined =>
  ts.isPropertyAccessExpression(expression) && properties.includes(expression.name.text) ? expression.expression : undefined;

/**
 * The name under a chain of modifiers, when it is one that takes them.
 * @param expression `test`, or `test.skip`
 * @param names the file's registering names
 * @returns the name, or `undefined`
 */
function modifiableNameOf(expression: ts.Expression, names: Names): string | undefined {
  if (ts.isIdentifier(expression)) return names.modifiable.has(expression.text) ? expression.text : undefined;
  const inner = targetOf(expression, MODIFIERS);
  return inner === undefined ? undefined : modifiableNameOf(inner, names);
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
 * @param argument the expression
 * @param file the parsed file that holds it
 * @returns the title, plain or not
 */
function titleOf(argument: ts.Expression, file: ts.SourceFile): Title {
  const path = file.fileName;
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
