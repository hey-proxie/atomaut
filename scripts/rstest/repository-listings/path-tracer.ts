/** Follows a path expression to where it starts, through the file's own bindings and into what the functions it calls return.
 *
 * A value imported from a file of this repository is the repository's when a path starts with it.
 *
 * UNKNOWN MEANS SELECTED. A path that starts at a parameter, at what another file's function answers, or at anything else this cannot follow, counts as the repository's when the file
 * names the repository anywhere.
 */

import ts from "typescript";

import { givenTo, returnedBy } from "../given-values.ts";
import type { Importing, Module } from "../index.types.ts";
import type { Finding, ImportedName, Trail } from "../repository-listings.types.ts";
import { hasRepositoryName, isRootedExpression } from "./repository-root.ts";
import { calleeName, childrenOf, functionNamed, isImportedName, isLocalImportCall, isLocalImportedName, localFunctionOf } from "./syntax.ts";

/** The path functions whose first argument says where the path starts; a later one is only a segment under it. */
const KEEPS_START: ReadonlySet<string> = new Set(["join", "resolve", "dirname", "normalize", "realpathSync", "fileURLToPath", "String"]);

/** The operators whose answer is one of their sides; a comparison answers neither. */
const EITHER_SIDE: ReadonlySet<ts.SyntaxKind> = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken]);

/** The tree's makers of a temporary directory (`temporaryDirectory`, `temporaryDirectoryForFile`): the one imported call whose answer is known not to be the repository. */
const TEMPORARY_MAKER = /^temporary/;

const MAX_BINDINGS = 12;

/** Whether the listed `path` of `module` is, or may be, the repository's, following `importing`. */
export function isOrMayBeRepository(path: ts.Expression, module: Module, importing: Importing): boolean {
  const tracer = new PathTracer(module, importing);
  tracer.follow(path, { startsPath: true, bindings: 0, properties: [], calls: [] });
  return tracer.found.has("repository") || (tracer.found.has("unknown") && hasRepositoryName(module.file, module.file.text));
}

/** `trail` as it stands for a part that only adds to the path. */
const segment = (trail: Trail): Trail => ({ ...trail, startsPath: false, properties: [] });

/** Follows path expressions to where they start, and keeps what it found on the way. */
class PathTracer {
  readonly found: Set<Finding>;
  private readonly checker: ts.TypeChecker;
  private readonly module: Module;
  private readonly importing: Importing;

  constructor(module: Module, importing: Importing, found = new Set<Finding>()) {
    this.module = module;
    this.checker = module.checker;
    this.importing = importing;
    this.found = found;
  }

  /** Record where the path expression `node` starts, `trail` saying how the trace came to it. */
  follow(node: ts.Node, trail: Trail): void {
    if (ts.isTypeNode(node)) return;
    if (node.kind === ts.SyntaxKind.ThisKeyword) this.found.add("unknown");
    else if (isRootedExpression(node)) this.found.add("repository");
    else if (ts.isStringLiteralLike(node)) this.startsAtText(node.text, trail);
    else if (ts.isIdentifier(node)) this.followDeclaration(this.checker.getSymbolAtLocation(node)?.declarations?.[0], trail);
    else if (ts.isCallExpression(node)) this.followCall(node, trail);
    else this.followValue(node, trail);
  }

  /** A path that starts (`trail`) with relative `text` starts at the process's directory, which is the repository. */
  private startsAtText(text: string, trail: Trail): void {
    if (text !== "" && trail.startsPath && !text.startsWith("/")) this.found.add("repository");
  }

  /** The `node` that holds a value (a property of one, an object literal) is followed to it with its `trail`; anything else through all its parts. */
  private followValue(node: ts.Node, trail: Trail): void {
    if (ts.isPropertyAccessExpression(node)) this.follow(node.expression, { ...trail, properties: [node.name.text, ...trail.properties] });
    else if (ts.isObjectLiteralExpression(node)) this.followObject(node, trail);
    else if (ts.isPropertyAssignment(node)) this.follow(node.initializer, trail);
    else if (ts.isShorthandPropertyAssignment(node)) this.followDeclaration(this.checker.getShorthandAssignmentValueSymbol(node)?.declarations?.[0], trail);
    else this.followComposite(node, trail);
  }

  private followComposite(node: ts.Node, trail: Trail): void {
    if (ts.isBinaryExpression(node)) this.followOperator(node, trail);
    else if (ts.isTemplateExpression(node)) this.followTemplate(node, trail);
    else if (ts.isConditionalExpression(node)) this.followAll([node.whenTrue, node.whenFalse], trail);
    else this.followAll(childrenOf(node), trail);
  }

  private followAll(nodes: readonly ts.Node[], trail: Trail): void {
    for (const node of nodes) this.follow(node, trail);
  }

  /** Only the property the `trail` asks for, when the object `node` spells it; else what it spreads, and all of them when it spreads nothing or nothing was asked. */
  private followObject(node: ts.ObjectLiteralExpression, trail: Trail): void {
    const [wanted, ...rest] = trail.properties;
    const asked = wanted === undefined ? undefined : node.properties.find((property) => property.name?.getText() === wanted);
    const spread = wanted === undefined ? [] : node.properties.filter(ts.isSpreadAssignment);
    if (asked !== undefined) this.follow(asked, { ...trail, properties: rest });
    else if (spread.length > 0) this.followAll(spread.map((each) => each.expression), trail);
    else this.followAll(node.properties, { ...trail, properties: [] });
  }

  /** In `node`, `a + b` starts where `a` does and `a ?? b` may answer either side; `trail` is how the trace came to it. */
  private followOperator(node: ts.BinaryExpression, trail: Trail): void {
    const isJoins = node.operatorToken.kind === ts.SyntaxKind.PlusToken;
    if (!isJoins && !EITHER_SIDE.has(node.operatorToken.kind)) return;
    this.follow(node.left, trail);
    this.follow(node.right, isJoins ? segment(trail) : trail);
  }

  /** The template `node` starts with its own text, or with its first interpolation when it has none before it; `trail` is how the trace came to it. */
  private followTemplate(node: ts.TemplateExpression, trail: Trail): void {
    const head = node.head.text;
    this.startsAtText(head, trail);
    for (const [at, span] of node.templateSpans.entries()) this.follow(span.expression, head === "" && at === 0 ? trail : segment(trail));
  }

  private followCall(call: ts.CallExpression, trail: Trail): void {
    if (trail.startsPath && isLocalImportCall(call)) this.found.add("repository");
    const mapping = mappedBy(call);
    if (mapping !== undefined) return this.followAll(returnedBy(mapping), trail);
    const isKeeps = KEEPS_START.has(calleeName(call) ?? "");
    for (const [at, argument] of call.arguments.entries()) this.follow(argument, isKeeps && at === 0 ? { ...trail, properties: [] } : segment(trail));
    if (ts.isPropertyAccessExpression(call.expression)) this.follow(call.expression.expression, { ...trail, properties: [] });
    if (ts.isIdentifier(call.expression)) this.followNamedCall(call.expression, trail);
  }

  /** A `callee` of this file is followed into what it returns; what another file's function answers is unknown to the `trail`, temporary makers aside. */
  private followNamedCall(callee: ts.Identifier, trail: Trail): void {
    const symbol = this.checker.getSymbolAtLocation(callee);
    const isImportedCall = isLocalImportedName(symbol?.declarations?.[0]) && !TEMPORARY_MAKER.test(callee.text);
    if (isImportedCall && trail.startsPath && !this.followImportedCall(symbol?.declarations?.[0], trail)) this.found.add("unknown");
    const local = localFunctionOf(symbol?.valueDeclaration);
    if (local === undefined || trail.calls.includes(local)) return;
    this.followAll(returnedBy(local), { ...trail, bindings: trail.bindings + 1, calls: [...trail.calls, local] });
  }

  /** Into what an imported function of this repository returns, when its `declaration` can be read: a fixture that answers a temporary directory answers none of the repository's (`trail`). */
  private followImportedCall(declaration: ts.Declaration | undefined, trail: Trail): boolean {
    if (declaration === undefined || !ts.isImportSpecifier(declaration)) return false;
    const from = this.moduleImporting(declaration);
    const function_ = from === undefined ? undefined : functionNamed(from.file, (declaration.propertyName ?? declaration.name).text);
    if (from === undefined || function_ === undefined) return false;
    if (!trail.calls.includes(function_)) new PathTracer(from, this.importing, this.found).followAll(returnedBy(function_), { ...trail, bindings: trail.bindings + 1, calls: [...trail.calls, function_] });
    return true;
  }

  private moduleImporting(declaration: ts.ImportSpecifier): Module | undefined {
    const specifier = ts.findAncestor(declaration, ts.isImportDeclaration)?.moduleSpecifier;
    return specifier !== undefined && ts.isStringLiteralLike(specifier) ? this.importing(this.module.path, specifier.text) : undefined;
  }

  /** Follow a name to the `declaration` that bound it, with the `trail` so far. A global has none here and is no path of the repository's. */
  private followDeclaration(declaration: ts.Declaration | undefined, trail: Trail): void {
    if (declaration === undefined || ts.isFunctionDeclaration(declaration)) return;
    if (isImportedName(declaration)) this.followImport(declaration, trail);
    else if (ts.isParameter(declaration)) this.followParameter(declaration, trail);
    else if (ts.isBindingElement(declaration)) this.followDestructured(declaration, trail);
    else if (ts.isVariableDeclaration(declaration)) this.followVariable(declaration, trail);
    else this.found.add("unknown");
  }

  private followImport(declaration: ImportedName, trail: Trail): void {
    if (trail.startsPath && isLocalImportedName(declaration)) this.found.add("repository");
  }

  /**
   * A parameter `declaration` of a function the `trail` follows is one of the call's arguments. Any other is what the file hands it (`walk("src")`, `withHome((home) => ...)`, a default), which is
   * followed too. When the file does not show every hand the parameter can be filled from, the path that starts at it is unknown as well.
   */
  private followParameter(declaration: ts.ParameterDeclaration, trail: Trail): void {
    const function_ = declaration.parent;
    if (trail.calls.includes(function_)) return;
    const { values, complete } = givenTo(this.checker, declaration);
    if (!complete && trail.startsPath) this.found.add("unknown");
    this.followAll(values, { ...trail, calls: [...trail.calls, function_] });
  }

  /** `const { root } = scratch()`: the `element` asks `root` of what `scratch()` answers, along its `trail`. */
  private followDestructured(element: ts.BindingElement, trail: Trail): void {
    const key = element.propertyName ?? element.name;
    const properties = ts.isObjectBindingPattern(element.parent) && ts.isIdentifier(key) ? [key.text, ...trail.properties] : [];
    this.followDeclaration(element.parent.parent as ts.Declaration, { ...trail, properties });
  }

  /** The `declaration` of a name is its value, traced along `trail`. A value that may have been changed since is unknown as well. */
  private followVariable(declaration: ts.VariableDeclaration, trail: Trail): void {
    const loop = declaration.parent.parent;
    const value = ts.isForOfStatement(loop) ? loop.expression : declaration.initializer;
    if (value === undefined || canHaveChanged(declaration, value)) this.found.add("unknown");
    if (value !== undefined && !ts.isArrowFunction(value)) this.followBound(value, trail);
  }

  /** One more binding on the way: past `MAX_BINDINGS` of them the `value` is unknown, and until then it is followed along `trail`. */
  private followBound(value: ts.Expression, trail: Trail): void {
    if (trail.bindings >= MAX_BINDINGS) this.found.add("unknown");
    else this.follow(value, { ...trail, bindings: trail.bindings + 1 });
  }
}

/** The callback of a `call` like `xs.map(fn)` and `xs.flatMap(fn)`: what they answer starts where what it returns does, not where `xs` does. */
function mappedBy(call: ts.CallExpression): ts.FunctionLikeDeclaration | undefined {
  const [callback] = call.arguments;
  const maps = ts.isPropertyAccessExpression(call.expression) && MAPS.has(call.expression.name.text);
  return maps && callback !== undefined && isFunctionExpressed(callback) ? callback : undefined;
}

const MAPS: ReadonlySet<string> = new Set(["map", "flatMap"]);

const isFunctionExpressed = (node: ts.Node): node is ts.ArrowFunction | ts.FunctionExpression => ts.isArrowFunction(node) || ts.isFunctionExpression(node);

/** A `let` may be reassigned, and an array declared empty (`value`) is filled later: neither is settled by its `declaration`. */
function canHaveChanged(declaration: ts.VariableDeclaration, value: ts.Expression): boolean {
  const isConstant = (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0;
  return !isConstant || (ts.isArrayLiteralExpression(value) && value.elements.length === 0);
}
