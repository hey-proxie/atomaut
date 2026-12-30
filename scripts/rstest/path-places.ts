/**
 * The directory of the repository a path expression names, read from the code and never run (HEY-298).
 *
 * A PATH THAT IS `Unreadable` MEANS "CANNOT SAY", AND THE CALLER TAKES THE WHOLE TREE. A segment that cannot be read leaves the path OPEN: it is somewhere under the directory read so far.
 *
 * @module
 */
import { posix } from "node:path";

import ts from "typescript";

import { isUnreadable } from "../../src/lib/unreadable.ts";
import type { Unreadable } from "../../src/lib/unreadable.types.ts";
import { givenTo, returnedBy } from "./given-values.ts";
import type { Importing, Module, Place } from "./index.types.ts";
import type { Read, ReadAction, RepositoryCheck } from "./path-places.types.ts";
import { arrayRunOver, exportedFrom, joined, parentOf, placeAt, skipAs } from "./path-places-syntax.ts";

const SAME_AS_ARGUMENT: ReadonlySet<string> = new Set(["fileURLToPath", "String", "realpathSync", "normalize"]);
const JOINS: ReadonlySet<string> = new Set(["join", "resolve"]);
const HOLDS_NO_SOURCE: ReadonlySet<string> = new Set(["node_modules", ".git", ".changeset"]);
/** The calls and names that answer the checkout itself (`project-config.ts`, `gh-call-inventory.ts`). */
const ROOT_CALLS: ReadonlySet<string> = new Set(["cwd", "judgedRoot"]);
const ROOT_NAMES: ReadonlySet<string> = new Set(["HOME_CHECKOUT", "HOME_SETTINGS"]);

const UNTOLD: Unreadable = { unreadable: "the path cannot be told from the code" };

const opened = (places: Read): Read => (isUnreadable(places) ? places : places.map((place) => ({ ...place, open: true })));

/** Whether `segment` names a folder that holds no source, so that a listing under it reads none. */
const hasNoSource = (segment: ts.Expression): boolean => ts.isStringLiteralLike(segment) && HOLDS_NO_SOURCE.has(segment.text);

const isWrapper = (node: ts.Node): node is ts.ParenthesizedExpression | ts.AsExpression | ts.NonNullExpression | ts.AwaitExpression =>
  ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node);

/** A segment `read` as no place of the repository is some other string, which is not nowhere. */
const somewhere = (read: Read): Read => (!isUnreadable(read) && read.length === 0 ? UNTOLD : read);

const hasBody = (node: ts.Node): node is ts.FunctionLikeDeclaration => ts.isFunctionLike(node) && "body" in node;

const calleeOf = ({ expression }: ts.CallExpression): string => {
  if (ts.isIdentifier(expression)) return expression.text;
  return ts.isPropertyAccessExpression(expression) ? expression.name.text : "";
};

export class PathPlaces {
  private readonly importing: Importing;
  private readonly canBeRepository: RepositoryCheck;
  private readonly following = new Set<ts.Node>();
  /** A walker handed its own path again: whatever it listed, it may have gone deeper. */
  private recursed = false;

  /** `importing` reads another file. `canBeRepository` is the tracer's answer: a path it places outside the repository lists nothing here. */
  constructor(importing: Importing, canBeRepository: RepositoryCheck) {
    this.canBeRepository = canBeRepository;
    this.importing = importing;
  }

  /** Where `node` of `module` may point, or why that cannot be said. */
  placesOf(node: ts.Expression, module: Module): Read {
    const places = this.read(node, module);
    return this.recursed ? opened(places) : places;
  }

  private read(node: ts.Expression, module: Module): Read {
    if (ts.isStringLiteralLike(node)) return node.text.startsWith("/") ? [] : [placeAt(node.text)];
    if (!this.canBeRepository(node, module)) return [];
    if (ts.isIdentifier(node)) return this.readName(node, module);
    if (ts.isCallExpression(node)) return this.readCall(node, module);
    if (ts.isNewExpression(node)) return this.readUrl(node, module);
    return this.readOther(node, module);
  }

  private readOther(node: ts.Expression, module: Module): Read {
    if (isWrapper(node)) return this.read(node.expression, module);
    if (ts.isTemplateExpression(node)) return this.readTemplate(node, module);
    return ts.isPropertyAccessExpression(node) ? this.readProperty(node, module) : UNTOLD;
  }

  /** The property access `node`: `url.pathname`, and `import.meta.dirname`, `.filename` and `.url` of `module`. */
  private readProperty(node: ts.PropertyAccessExpression, module: Module): Read {
    const { text } = node.name;
    if (text === "pathname") return this.read(node.expression, module);
    if (!ts.isMetaProperty(node.expression)) return UNTOLD;
    if (text === "dirname") return [placeAt(posix.dirname(module.path))];
    return text === "url" || text === "filename" ? [placeAt(module.path)] : UNTOLD;
  }

  private readName(node: ts.Identifier, module: Module): Read {
    if (ROOT_NAMES.has(node.text)) return [placeAt("")];
    const declaration = module.checker.getSymbolAtLocation(node)?.declarations?.[0];
    if (declaration === undefined) return UNTOLD;
    if (ts.isImportSpecifier(declaration)) return this.readImport(declaration, module);
    if (ts.isParameter(declaration)) return this.readParameter(declaration, module);
    return ts.isVariableDeclaration(declaration) ? this.readVariable(declaration, module) : UNTOLD;
  }

  private readVariable(declaration: ts.VariableDeclaration, module: Module): Read {
    const loop = declaration.parent.parent;
    if (ts.isForOfStatement(loop)) return this.readElements(loop.expression, module);
    const isConstant = (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0;
    return isConstant && declaration.initializer !== undefined ? this.read(declaration.initializer, module) : UNTOLD;
  }

  private readImport(declaration: ts.ImportSpecifier, module: Module): Read {
    const statement = ts.findAncestor(declaration, ts.isImportDeclaration);
    return this.readExport(statement?.moduleSpecifier, (declaration.propertyName ?? declaration.name).text, module);
  }

  /** What `module` gets as `exported` from the file `specifier` names. */
  private readExport(specifier: ts.Expression | undefined, exported: string, module: Module): Read {
    const from = specifier !== undefined && ts.isStringLiteralLike(specifier) ? this.importing(module.path, specifier.text) : undefined;
    const source = from === undefined ? undefined : exportedFrom(from.file, exported);
    if (from === undefined || source === undefined) return UNTOLD;
    return "declaration" in source ? this.readVariable(source.declaration, from) : this.readExport(source.specifier, source.name, from);
  }

  private readParameter(declaration: ts.ParameterDeclaration, module: Module): Read {
    if (this.following.has(declaration)) {
      this.recursed = true;
      return [];
    }
    const arrayExpression = arrayRunOver(declaration);
    return arrayExpression === undefined ? this.readGiven(declaration, module) : this.readElements(arrayExpression, module);
  }

  private readGiven(declaration: ts.ParameterDeclaration, module: Module): Read {
    const { values, complete } = givenTo(module.checker, declaration);
    return complete ? this.whileFollowing(declaration, () => this.readEach(values, module)) : UNTOLD;
  }

  /** Run `read` with `node` marked as being followed, so that a path that comes back to it ends there. */
  private whileFollowing(node: ts.Node, read: ReadAction): Read {
    this.following.add(node);
    const places = read();
    this.following.delete(node);
    return places;
  }

  private readEach(nodes: readonly ts.Expression[], module: Module): Read {
    const places = nodes.map((each) => this.read(each, module));
    const told = places.filter((each): each is Place[] => !isUnreadable(each));
    return told.length === places.length ? told.flat() : UNTOLD;
  }

  /** What an element of the array `node` of `module` may be: of a literal, or of a `const` that holds one. */
  private readElements(node: ts.Expression, module: Module): Read {
    if (ts.isArrayLiteralExpression(node)) return this.readEach(node.elements, module);
    if (ts.isAsExpression(node)) return this.readElements(node.expression, module);
    return ts.isIdentifier(node) ? this.readNamedElements(node, module) : UNTOLD;
  }

  /** The elements of a `const` array of `module` that `node` names and nothing fills or changes afterwards. */
  private readNamedElements(node: ts.Identifier, module: Module): Read {
    const declaration = module.checker.getSymbolAtLocation(node)?.declarations?.[0];
    if (declaration === undefined || !ts.isVariableDeclaration(declaration) || declaration.initializer === undefined) return UNTOLD;
    const value = skipAs(declaration.initializer);
    const written = new RegExp(String.raw`\b${node.text}(\.(push|unshift|splice)\(|\[[^\]]*\]\s*=[^=])`);
    const settled = ts.isArrayLiteralExpression(value) && value.elements.length > 0 && !written.test(module.file.text);
    return settled ? this.readElements(value, module) : UNTOLD;
  }

  private readCall(call: ts.CallExpression, module: Module): Read {
    const callee = calleeOf(call);
    const [first] = call.arguments;
    if (ROOT_CALLS.has(callee)) return [placeAt("")];
    if (first === undefined) return this.readReturned(call, module);
    if (callee === "toolFile") return [ts.isStringLiteralLike(first) ? placeAt(first.text) : { dir: "", open: true }];
    if (JOINS.has(callee)) return this.readJoin(call.arguments, module);
    return this.readPathCall(call, module);
  }

  private readPathCall(call: ts.CallExpression, module: Module): Read {
    const callee = calleeOf(call);
    const [first] = call.arguments;
    if (SAME_AS_ARGUMENT.has(callee)) return this.read(first, module);
    if (callee !== "dirname") return this.readReturned(call, module);
    const places = this.read(first, module);
    return isUnreadable(places) ? places : places.map(({ dir, open }) => ({ dir: parentOf(dir), open }));
  }

  private readJoin([first, ...segments]: ts.NodeArray<ts.Expression>, module: Module): Read {
    if (segments.some(hasNoSource)) return [];
    let places = this.read(first, module);
    for (const segment of segments) places = isUnreadable(places) ? places : this.addSegment(places, segment, module);
    return places;
  }

  /** Each of `places` with `segment` of `module` under it. */
  private addSegment(places: Place[], segment: ts.Expression, module: Module): Place[] {
    const read = ts.isStringLiteralLike(segment) ? [placeAt(segment.text)] : somewhere(this.readSegment(segment, module));
    return places.flatMap((place) => {
      if (isUnreadable(read) || place.open) return { ...place, open: true };
      return read.map((part) => ({ dir: joined(place.dir, part.dir), open: part.open }));
    });
  }

  /** A `segment` read from a name of `module`, or `Unreadable`: the path is then open. Only literals and loops over them are read, never a path from somewhere. */
  private readSegment(segment: ts.Expression, module: Module): Read {
    const declaration = ts.isIdentifier(segment) ? module.checker.getSymbolAtLocation(segment)?.declarations?.[0] : undefined;
    if (declaration === undefined) return UNTOLD;
    if (ts.isVariableDeclaration(declaration)) return this.readVariable(declaration, module);
    const arrayExpression = ts.isParameter(declaration) ? arrayRunOver(declaration) : undefined;
    return arrayExpression === undefined ? UNTOLD : this.readElements(arrayExpression, module);
  }

  /** `node` of `module`, when it is `new URL(relative, base)`: a base that names a file is left for its directory. */
  private readUrl(node: ts.NewExpression, module: Module): Read {
    const [relative, base] = node.arguments ?? [];
    if (base === undefined || node.expression.getText() !== "URL") return UNTOLD;
    const from = base.getText() === "import.meta.url" ? [placeAt(posix.dirname(module.path))] : this.read(base, module);
    if (!ts.isStringLiteralLike(relative)) return relative.getText().includes("..") ? UNTOLD : opened(from);
    return isUnreadable(from) ? from : from.map(({ dir, open }) => ({ dir: joined(dir, relative.text), open }));
  }

  private readTemplate(node: ts.TemplateExpression, module: Module): Read {
    const head = node.head.text;
    if (node.templateSpans.some((span) => span.literal.text.includes(".."))) return UNTOLD;
    if (head === "") return opened(this.read(node.templateSpans[0].expression, module));
    return head.startsWith("/") ? [] : [{ dir: parentOf(`${head}_`), open: true }];
  }

  /** What a function of `module` returns to `call`. */
  private readReturned(call: ts.CallExpression, module: Module): Read {
    const declared = ts.isIdentifier(call.expression) ? module.checker.getSymbolAtLocation(call.expression)?.valueDeclaration : undefined;
    const function_ = declared !== undefined && ts.isVariableDeclaration(declared) ? declared.initializer : declared;
    if (function_ === undefined || !hasBody(function_) || this.following.has(function_)) return UNTOLD;
    return this.whileFollowing(function_, () => this.readEach(returnedBy(function_), module));
  }
}
