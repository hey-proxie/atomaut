/**
 * The test titles one source file holds (HEY-356), read with the TypeScript parser, so a `test("…")` inside a string or a comment is not one.
 * A test is a call of a name of `TITLE_CALLS`, of what stands for `test` or `it` (an import alias, a `const` of the file, a member or a factory call of one, to any depth), or of a wrapper: a function that titles a test with its first parameter, declared in the file or imported by name from a relative path.
 * Names are read for the whole file, not by scope. `describe` is only a container: the whole file is walked, and its own title is not counted.
 */
import { posix } from "node:path";

import ts from "typescript";

import type { Import, Names, Title } from "./read-titles.types.ts";

/** The names whose call registers a test. */
export const TITLE_CALLS: readonly string[] = ["test", "it", "testEach", "testEachWith", "testInProject"];

const MODIFIABLE: ReadonlySet<string> = new Set(["test", "it"]);
const MODIFIERS: readonly string[] = ["skip", "only", "todo", "concurrent", "fails", "sequential"];
const FACTORIES: readonly string[] = ["each", "for", "extend", "skipIf", "runIf"];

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
  const nodes = nodesOf(file);
  const known = knownNamesOf(file, nodes);
  const names = { ...known, calls: new Set([...known.calls, ...importedWrappers, ...wrappersAmong(nodes, known)]) };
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
  const nodes = nodesOf(file);
  return wrappersAmong(nodes, knownNamesOf(file, nodes));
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
export function nodesOf(root: ts.Node): ts.Node[] {
  const nodes: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    nodes.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return nodes;
}

/**
 * The names of a file that register a test, its constants that stand for one included. A constant of a constant counts, in whatever order the file declares them.
 * @param file the parsed file
 * @param nodes every node of the file
 * @returns the names
 */
function knownNamesOf(file: ts.SourceFile, nodes: readonly ts.Node[]): Names {
  const constants = nodes.filter(isConstantList).flatMap((list) => [...list.declarations]);
  let names = importedNamesOf(file);
  for (let found = newNamesOf(constants, names); found.length > 0; found = newNamesOf(constants, names)) {
    names = { calls: new Set([...names.calls, ...found]), modifiable: new Set([...names.modifiable, ...found]) };
  }
  return names;
}

/** The names that `constants` declare for a test and `names` does not hold yet. */
const newNamesOf = (constants: readonly ts.VariableDeclaration[], names: Names): string[] =>
  constants.flatMap((declaration) => namesStoodBy(declaration, names)).filter((name) => !names.modifiable.has(name));

/**
 * The registering names a file starts with, and what it imports them as (`import { test as nodeTest }`, `import nodeTest from "node:test"`).
 * @param file the parsed file
 * @returns the names
 */
function importedNamesOf(file: ts.SourceFile): Names {
  const imports = file.statements.filter(ts.isImportDeclaration);
  const named = imports.flatMap(importedElementsOf).filter((element) => element.propertyName !== undefined && MODIFIABLE.has(element.propertyName.text));
  const defaults = imports.filter((declaration) => specifierOf(declaration) === "node:test").flatMap((declaration) => declaration.importClause?.name ?? []);
  const aliases = [...named.map((element) => element.name), ...defaults].map((name) => name.text);
  return { calls: new Set([...TITLE_CALLS, ...aliases]), modifiable: new Set([...MODIFIABLE, ...aliases]) };
}

const isConstantList = (node: ts.Node): node is ts.VariableDeclarationList => ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;

/**
 * The names a constant declares for `test` or `it`: its own, or those of the modifiers it takes out of one (`const { skip } = test`).
 * @param declaration one declaration of a `const`
 * @param declaration.name what it declares
 * @param declaration.initializer its value
 * @param names the names known so far
 * @returns the names, none when the value does not stand for a test
 */
function namesStoodBy({ name, initializer }: ts.VariableDeclaration, names: Names): string[] {
  if (initializer === undefined || !isStandingForTest(initializer, names)) return [];
  if (ts.isIdentifier(name)) return [name.text];
  return ts.isObjectBindingPattern(name) ? name.elements.flatMap(modifierNameOf) : [];
}

function modifierNameOf({ propertyName, name }: ts.BindingElement): string[] {
  const taken = propertyName ?? name;
  return ts.isIdentifier(name) && ts.isIdentifier(taken) && MODIFIERS.includes(taken.text) ? [name.text] : [];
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
  return declared !== undefined && parameter !== undefined && isUsedInTitle(declared, parameter, names) ? name.text : undefined;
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
function isUsedInTitle(body: ts.Node, parameter: string, names: Names): boolean {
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
  if (!ts.isCallExpression(node) || !isRegistering(node.expression, names)) return undefined;
  const [first] = node.arguments;
  if (first === undefined) return undefined;
  return ts.isIdentifier(node.expression) && node.expression.text === "testEachWith" ? titlePropertyOf(first) ?? first : first;
}

/** Whether a call of `callee` registers a test: one of the `names` that does, or an expression that stands for `test` or `it`. */
const isRegistering = (callee: ts.Expression, names: Names): boolean => (ts.isIdentifier(callee) ? names.calls.has(callee.text) : isStandingForTest(callee, names));

/**
 * Whether an expression stands for `test` or `it`: such a name, a modifier or a factory call of one, or a choice between two, bracketed or typed as may be. A property of anything else, such as `/x/.test`, does not.
 * @param expression what is called, or a constant's value
 * @param names the names known so far
 * @returns true when it does
 */
function isStandingForTest(expression: ts.Expression, names: Names): boolean {
  const inner = unwrapped(expression);
  if (ts.isIdentifier(inner)) return names.modifiable.has(inner.text);
  if (ts.isConditionalExpression(inner)) return isStandingForTest(inner.whenTrue, names) && isStandingForTest(inner.whenFalse, names);
  const target = factoryTargetOf(inner) ?? targetOf(inner, MODIFIERS);
  return target !== undefined && isStandingForTest(target, names);
}

/** `expression` without the brackets, `as` and `satisfies` around it. PURE. */
function unwrapped(expression: ts.Expression): ts.Expression {
  let inner = expression;
  while (ts.isParenthesizedExpression(inner) || ts.isAsExpression(inner) || ts.isSatisfiesExpression(inner)) inner = inner.expression;
  return inner;
}

/**
 * What a table or condition is applied to: `it` of `it.each(cases)`, of ``it.each`table` `` and of `it.skipIf(x)`.
 * @param expression what may apply one
 * @returns the expression before the factory, or `undefined` when `expression` applies none
 */
function factoryTargetOf(expression: ts.Expression): ts.Expression | undefined {
  if (ts.isCallExpression(expression)) return targetOf(expression.expression, FACTORIES);
  return ts.isTaggedTemplateExpression(expression) ? targetOf(expression.tag, FACTORIES) : undefined;
}

const targetOf = (expression: ts.Expression, properties: readonly string[]): ts.Expression | undefined =>
  ts.isPropertyAccessExpression(expression) && properties.includes(expression.name.text) ? expression.expression : undefined;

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
  return plain === undefined ? { path, text: argument.getText(file).replaceAll(/\s+/g, " "), plain: false } : { path, text: plain, plain: true };
}

/**
 * The string an expression writes out: a literal, a template with no substitution, or those joined with `+`.
 * @param expression the title expression
 * @returns the string, or `undefined` when only a run would know it
 */
export function plainTextOf(expression: ts.Expression): string | undefined {
  let inner: ts.Expression = expression;
  while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
  if (ts.isStringLiteralLike(inner)) return inner.text;
  if (!ts.isBinaryExpression(inner) || inner.operatorToken.kind !== ts.SyntaxKind.PlusToken) return undefined;
  const left = plainTextOf(inner.left);
  const right = plainTextOf(inner.right);
  return left === undefined || right === undefined ? undefined : left + right;
}
