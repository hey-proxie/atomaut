/**
 * The test titles one source file holds (HEY-356), read with the TypeScript parser, so a `test("…")` inside a string or a comment is not one.
 * A test is a call of a name of `TITLE_CALLS`, of an import alias of `test` or `it`, or of a wrapper the same file declares: a function that titles a test with its first parameter. `describe` is only a container: the whole file is walked, and its own title is not counted.
 */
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

/**
 * Every test title of a file, in the order the file writes them. PURE.
 * @param path the file's path, whose extension says how it is parsed
 * @param source the file's text
 * @returns one entry for each registering call
 */
export function readTitles(path: string, source: string): Title[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const imported = importedNamesOf(file);
  const nodes = nodesOf(file);
  const wrappers = nodes.flatMap((node) => wrapperNameOf(node, imported) ?? []);
  const names = { ...imported, calls: new Set([...imported.calls, ...wrappers]) };
  return nodes.flatMap((node) => {
    const argument = ts.isCallExpression(node) ? titleArgumentOf(node, names) : undefined;
    return argument === undefined ? [] : [titleOf(path, argument, file)];
  });
}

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
  const defaults = imports.filter((declaration) => (declaration.moduleSpecifier as ts.StringLiteral).text === "node:test").flatMap((declaration) => declaration.importClause?.name ?? []);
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
  return parameter !== undefined && titlesWith(declared as ts.Node, parameter, names) ? name.text : undefined;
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
function titlesWith(body: ts.Node, parameter: string, names: Names): boolean {
  return nodesOf(body).some((node) => {
    const argument = ts.isCallExpression(node) ? titleArgumentOf(node, names) : undefined;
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
