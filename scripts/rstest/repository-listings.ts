/**
 * Whether a test file lists a directory of the repository, or only one it made: the path half of `select-tests.ts`'s tree-reader rule (HEY-54).
 *
 * MOST TESTS THAT CALL `readdirSync` LIST A TEMPORARY OR HOME DIRECTORY THEY MADE, AND NO SOURCE CHANGE CAN CHANGE WHAT THEY READ. So each listed path is followed back to where it
 * starts, through the file's own bindings, with TypeScript resolving each name so that a walker's `dir` parameter is not taken for a `const dir` elsewhere in the file.
 *
 * A value imported from a file of this repository is the repository's when a path starts with it.
 *
 * UNKNOWN MEANS SELECTED. A path that starts at a parameter, at what another file's function answers, or at anything else this cannot follow, counts as the repository's when the file
 * names the repository anywhere.
 *
 * @module
 */
import { posix } from "node:path";
import ts from "typescript";
import { isJsxFile } from "../../src/lib/blank-comments.ts";
import { givenTo, returnedBy } from "./given-values.ts";
import { type Importing, type Module, PathPlaces, type Place } from "./path-places.ts";
import type { SourceText } from "./import-graph.ts";

const LISTERS: ReadonlySet<string> = new Set(["readdirSync", "readdir", "opendirSync", "globSync"]);
/** The expressions that are the repository wherever they stand: this file's own place, the process's directory and the two helpers that answer a checkout. */
const ROOTED_EXPRESSION = /^(import\.meta\.(url|dirname|filename)$|process\.cwd\(\)$|(toolFile|judgedRoot)\()/;
const NAMES_ROOTED_EXPRESSION = /\bimport\.meta\.(url|dirname|filename)\b|\bprocess\.cwd\(\)|\b(toolFile|judgedRoot)\(/;
/** The names the tree gives an exported repository root (`HOME_CHECKOUT`, `SHIPPED_DIR`, `repoRoot`): a file that imports or destructures one can hand it to a walker's parameter. */
const ROOT_NAME = /((^|_)(ROOT|CHECKOUT|SRC|DIR)|Root|Checkout)$/;
/** The path functions whose first argument says where the path starts; a later one is only a segment under it. */
const KEEPS_START: ReadonlySet<string> = new Set(["join", "resolve", "dirname", "normalize", "realpathSync", "fileURLToPath", "String"]);
/** The operators whose answer is one of their sides; a comparison answers neither. */
const EITHER_SIDE: ReadonlySet<ts.SyntaxKind> = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken]);
/** The tree's makers of a temporary directory (`tmpDir`, `temporaryDirectoryForFile`): the one imported call whose answer is known not to be the repository. */
const TEMPORARY_MAKER = /^tmp/;
const MAX_BINDINGS = 12;

type ImportedName = ts.ImportSpecifier | ts.ImportClause | ts.NamespaceImport;
type Finding = "repository" | "unknown";

/** Where a trace stands. */
interface Trail {
  /** Whether this expression is where the path starts, not a segment under it. */
  startsPath: boolean;
  bindings: number;
  /** The properties asked of the value being followed, outermost first: `paths.cli` asks `cli`. */
  properties: readonly string[];
  /** The local functions being followed into, whose parameters are the arguments the call already followed. */
  calls: readonly ts.Node[];
}

/** The repository directories the test file `source` lists: none, some, or the whole tree when a listed path cannot be read. `sourceAt` reads the files it imports from. */
export function listedPlaces(source: SourceText, sourceAt: SourceAt): Place[] | "tree" {
  if (![...LISTERS].some((lister) => source.text.includes(lister))) return [];
  const module = moduleOf(source);
  const importing = importingFrom(sourceAt);
  const listings = listingCalls(module.file).map((call) => placesListed(call, module, importing));
  return listings.every((listed) => listed !== null) ? listings.flat() : "tree";
}

/** How a file imports another, when `sourceAt` holds it. */
function importingFrom(sourceAt: SourceAt): Importing {
  return (from, specifier) => {
    const imported = specifier.startsWith(".") ? sourceAt(posix.join(posix.dirname(from), specifier)) : undefined;
    return imported === undefined ? undefined : moduleOf(imported);
  };
}

/** What the listing `call` of `module` reads of the repository, following `importing`; null when that cannot be said. */
function placesListed(call: ts.CallExpression, module: Module, importing: Importing): Place[] | null {
  const reading = (path: ts.Expression, of: Module): boolean => mayBeRepository(path, of, importing);
  const [path] = call.arguments;
  if (!reading(path, module)) return [];
  const listed = calleeName(call) === "globSync" ? null : new PathPlaces(importing, reading).placesOf(path, module);
  return listed !== null && descends(call) ? listed.map((place) => ({ ...place, open: true })) : listed;
}

/** The source of a repo-relative path, when the selection holds it. */
export type SourceAt = (path: string) => SourceText | undefined;

/** Whether the listed `path` of `module` is, or may be, the repository's, following `importing`. */
function mayBeRepository(path: ts.Expression, module: Module, importing: Importing): boolean {
  const tracer = new PathTracer(module, importing);
  tracer.follow(path, { startsPath: true, bindings: 0, properties: [], calls: [] });
  return tracer.found.has("repository") || (tracer.found.has("unknown") && namesRepository(module.file, module.file.text));
}

/** Whether the options of a listing `call` ask for more than the direct children: anything but a literal that does not say `recursive`. */
function descends(call: ts.CallExpression): boolean {
  const options = call.arguments[1];
  if (options === undefined || ts.isStringLiteralLike(options)) return false;
  return !ts.isObjectLiteralExpression(options) || options.properties.some(asksRecursive);
}

/** A `property` that asks to descend, or that may: a spread. */
function asksRecursive(property: ts.ObjectLiteralElementLike): boolean {
  if (ts.isSpreadAssignment(property)) return true;
  if (property.name.getText() !== "recursive") return false;
  return !ts.isPropertyAssignment(property) || property.initializer.kind !== ts.SyntaxKind.FalseKeyword;
}

const modules = new WeakMap<SourceText, Module>();
function moduleOf(source: SourceText): Module {
  const known = modules.get(source) ?? { path: source.path, ...parse(source) };
  modules.set(source, known);
  return known;
}

/**
 * A one-file program of `raw`: names resolve within the file, and no library or import is read. TypeScript decides by the file name's extension whether `<x>` opens an element or asserts a type,
 * so the name it is given follows `path`'s (HEY-128).
 */
function parse({ path, raw }: SourceText): { file: ts.SourceFile; checker: ts.TypeChecker } {
  const name = isJsxFile(path) ? "/listing.tsx" : "/listing.ts";
  const file = ts.createSourceFile(name, raw, ts.ScriptTarget.Latest, true);
  const checker = ts.createProgram({ rootNames: [name], options: { noLib: true, noResolve: true }, host: hostOf({ name, text: raw, file }) }).getTypeChecker();
  return { file, checker };
}

/** A compiler host that holds the one `file`, read from `text` under `name`, and nothing else. */
function hostOf({ name, text, file }: { name: string; text: string; file: ts.SourceFile }): ts.CompilerHost {
  return {
    getSourceFile: (asked) => (asked === name ? file : undefined),
    getDefaultLibFileName: () => "lib.d.ts",
    writeFile: () => {},
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (path) => path,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (asked) => asked === name, readFile: (asked) => (asked === name ? text : undefined),
  };
}

/** Every call to a directory lister with a path at or under `node`, `readdirSync(x)` and `fs.readdirSync(x)` alike. */
function listingCalls(node: ts.Node): ts.CallExpression[] {
  const own = ts.isCallExpression(node) && LISTERS.has(calleeName(node) ?? "") && node.arguments.length > 0 ? [node] : [];
  return [...own, ...childrenOf(node).flatMap(listingCalls)];
}

/** The name `call` calls, bare or as a method. */
function calleeName(call: ts.CallExpression): string | undefined {
  if (ts.isIdentifier(call.expression)) return call.expression.text;
  return ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;
}

/** Whether the file (`file` parsed, `text` as blanked) names the repository anywhere. */
function namesRepository(file: ts.SourceFile, text: string): boolean {
  const bindsRootName = (node: ts.Node): boolean => {
    const bound = ts.isImportSpecifier(node) || ts.isBindingElement(node);
    return (bound && ROOT_NAME.test(node.name.getText())) || childrenOf(node).some(bindsRootName);
  };
  return NAMES_ROOTED_EXPRESSION.test(text) || bindsRootName(file);
}

function childrenOf(node: ts.Node): ts.Node[] {
  const children: ts.Node[] = [];
  ts.forEachChild(node, (child) => { children.push(child); });
  return children;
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
    if (trail.startsPath && text !== "" && !text.startsWith("/")) this.found.add("repository");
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
    const joins = node.operatorToken.kind === ts.SyntaxKind.PlusToken;
    if (!joins && !EITHER_SIDE.has(node.operatorToken.kind)) return;
    this.follow(node.left, trail);
    this.follow(node.right, joins ? segment(trail) : trail);
  }

  /** The template `node` starts with its own text, or with its first interpolation when it has none before it; `trail` is how the trace came to it. */
  private followTemplate(node: ts.TemplateExpression, trail: Trail): void {
    const head = node.head.text;
    this.startsAtText(head, trail);
    node.templateSpans.forEach((span, at) => this.follow(span.expression, head === "" && at === 0 ? trail : segment(trail)));
  }

  private followCall(call: ts.CallExpression, trail: Trail): void {
    if (trail.startsPath && isLocalImportCall(call)) this.found.add("repository");
    const mapping = mappedBy(call);
    if (mapping !== undefined) return this.followAll(returnedBy(mapping), trail);
    const keeps = KEEPS_START.has(calleeName(call) ?? "");
    call.arguments.forEach((argument, at) => this.follow(argument, keeps && at === 0 ? { ...trail, properties: [] } : segment(trail)));
    if (ts.isPropertyAccessExpression(call.expression)) this.follow(call.expression.expression, { ...trail, properties: [] });
    if (ts.isIdentifier(call.expression)) this.followNamedCall(call.expression, trail);
  }

  /** A `callee` of this file is followed into what it returns; what another file's function answers is unknown to the `trail`, temporary makers aside. */
  private followNamedCall(callee: ts.Identifier, trail: Trail): void {
    const symbol = this.checker.getSymbolAtLocation(callee);
    const importedCall = isLocalImportedName(symbol?.declarations?.[0]) && !TEMPORARY_MAKER.test(callee.text);
    if (trail.startsPath && importedCall && !this.followImportedCall(symbol?.declarations?.[0], trail)) this.found.add("unknown");
    const local = localFunctionOf(symbol?.valueDeclaration);
    if (local === undefined || trail.calls.includes(local)) return;
    this.followAll(returnedBy(local), { ...trail, bindings: trail.bindings + 1, calls: [...trail.calls, local] });
  }

  /** Into what an imported function of this repository returns, when its `declaration` can be read: a fixture that answers a temporary directory answers none of the repository's (`trail`). */
  private followImportedCall(declaration: ts.Declaration | undefined, trail: Trail): boolean {
    if (declaration === undefined || !ts.isImportSpecifier(declaration)) return false;
    const from = this.moduleImporting(declaration);
    const fn = from === undefined ? undefined : functionNamed(from.file, (declaration.propertyName ?? declaration.name).text);
    if (from === undefined || fn === undefined) return false;
    if (!trail.calls.includes(fn)) new PathTracer(from, this.importing, this.found).followAll(returnedBy(fn), { ...trail, bindings: trail.bindings + 1, calls: [...trail.calls, fn] });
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
    const fn = declaration.parent;
    if (trail.calls.includes(fn)) return;
    const { values, complete } = givenTo(this.checker, declaration);
    if (!complete && trail.startsPath) this.found.add("unknown");
    this.followAll(values, { ...trail, calls: [...trail.calls, fn] });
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
    if (value === undefined || mayHaveChanged(declaration, value)) this.found.add("unknown");
    if (value !== undefined && !ts.isArrowFunction(value)) this.followBound(value, trail);
  }

  /** One more binding on the way: past `MAX_BINDINGS` of them the `value` is unknown, and until then it is followed along `trail`. */
  private followBound(value: ts.Expression, trail: Trail): void {
    if (trail.bindings >= MAX_BINDINGS) this.found.add("unknown");
    else this.follow(value, { ...trail, bindings: trail.bindings + 1 });
  }
}

/** The function `name` that `file` declares. */
function functionNamed(file: ts.SourceFile, name: string): ts.FunctionLikeDeclaration | undefined {
  const declarations = file.statements.flatMap(declaredBy);
  return localFunctionOf(declarations.find((each) => each.name !== undefined && ts.isIdentifier(each.name) && each.name.text === name));
}

/** The functions and variables the top-level `statement` declares. */
function declaredBy(statement: ts.Statement): Array<ts.FunctionDeclaration | ts.VariableDeclaration> {
  if (ts.isFunctionDeclaration(statement)) return [statement];
  return ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : [];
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
function mayHaveChanged(declaration: ts.VariableDeclaration, value: ts.Expression): boolean {
  const isConstant = (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0;
  return !isConstant || (ts.isArrayLiteralExpression(value) && value.elements.length === 0);
}

/** Whether `node` is the repository by itself, whatever it is given. */
function isRootedExpression(node: ts.Node): boolean {
  return (ts.isPropertyAccessExpression(node) || ts.isCallExpression(node)) && ROOTED_EXPRESSION.test(node.getText());
}

function localFunctionOf(declaration: ts.Declaration | undefined): ts.FunctionLikeDeclaration | undefined {
  if (declaration === undefined) return undefined;
  if (ts.isFunctionDeclaration(declaration)) return declaration;
  const value = ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
  if (value === undefined) return undefined;
  return ts.isArrowFunction(value) || ts.isFunctionExpression(value) ? value : undefined;
}

const isImportedName = (declaration: ts.Declaration): declaration is ImportedName => ts.isImportSpecifier(declaration) || ts.isImportClause(declaration) || ts.isNamespaceImport(declaration);

/** Whether `declaration` is a name imported from a file of this repository (`HOME_CHECKOUT`, `SHIPPED_DIR`): a value so named is a place in it, where a package's or Node's is not. */
function isLocalImportedName(declaration: ts.Declaration | undefined): boolean {
  if (declaration !== undefined && ts.isBindingElement(declaration)) return isLocalDynamicImport(declaration.parent.parent);
  if (declaration === undefined || !isImportedName(declaration)) return false;
  const statement = ts.findAncestor(declaration, ts.isImportDeclaration);
  return statement !== undefined && isRelativeSpecifier(statement.moduleSpecifier);
}

/** Whether `bound` is `await import("./...")`: the names taken from it are another file's, as a static import's are. */
function isLocalDynamicImport(bound: ts.Node): boolean {
  if (!ts.isVariableDeclaration(bound) || bound.initializer === undefined) return false;
  const value = ts.isAwaitExpression(bound.initializer) ? bound.initializer.expression : bound.initializer;
  return ts.isCallExpression(value) && isLocalImportCall(value);
}

/** Whether `call` is `import("./...")`. */
const isLocalImportCall = (call: ts.CallExpression): boolean => call.expression.kind === ts.SyntaxKind.ImportKeyword && call.arguments.some(isRelativeSpecifier);

const isRelativeSpecifier = (specifier: ts.Expression): boolean => ts.isStringLiteralLike(specifier) && specifier.text.startsWith(".");
