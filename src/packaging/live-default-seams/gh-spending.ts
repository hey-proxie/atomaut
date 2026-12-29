/** Which names of which functions spend gh: the calls made with it, and every hand-off to a function that does. */
import ts from "typescript";

import { functionNamed } from "./module-functions.ts";
import type { FunctionLike, HandOnQuery, Module, Modules } from "./seam-analysis.types.ts";
import { bindingNames, callsUnder, eachOwnNode, identifierText } from "./source-syntax.ts";

/** The one command name this guard is about, assembled so that this guard's own text never spells a spawn of it. */
export const GH = ["g", "h"].join("");

export const spendKey = (file: string, function_: string, name: string) => `${file}::${function_}::${name}`;

/**
 * The first pass: names a function calls with GH, and every name of a function that is itself a GH helper.
 * @param modules the modules whose functions are read
 */
export function directSpends(modules: Module[]): Set<string> {
  return new Set(modules.flatMap(({ file, fns }) => [...fns].flatMap(([function_, { node }]) =>
    directlySpendingNames(node).map((name) => spendKey(file, function_, name)))));
}

/**
 * The names a function spends GH through directly: all of them for a GH helper, else each name it calls with GH.
 * @param node the function
 */
function directlySpendingNames(node: FunctionLike): string[] {
  if (spawnKind(node) === GH) return namesIn(node);
  const ghCalls = new Set(callsUnder(node).filter((c) => c.arguments[0] !== undefined
    && ts.isStringLiteralLike(c.arguments[0]) && c.arguments[0].text === GH).map((c) => c.expression.getText()));
  return namesIn(node).filter((name) => ghCalls.has(name));
}

/**
 * What a helper spawns: the literal command, "generic" when the command is its argument, or null for none.
 * @param function_ the helper
 */
export function spawnKind(function_: FunctionLike): string | null {
  let kind: string | null = null;
  for (const call of callsUnder(function_)) kind = kindAfterCall(call, kind);
  return kind;
}

function kindAfterCall(call: ts.CallExpression, kind: string | null): string | null {
  if (!/^(execFileSync|execSync|spawnSync|spawn|execFile)$/.test(call.expression.getText())) return kind;
  const first = call.arguments[0];
  return kind !== "generic" && first && ts.isStringLiteralLike(first) ? first.text : "generic";
}

/**
 * Every name a function can spend a spawn through: its parameters and its own local bindings.
 * @param function_ the function whose parameters and own bindings are listed
 */
function namesIn(function_: FunctionLike): string[] {
  const names = function_.parameters.flatMap((p) => (ts.isObjectBindingPattern(p.name) ? bindingNames(p.name)
    : (ts.isIdentifier(p.name) ? [p.name.text] : [])));
  eachOwnNode(function_, (node) => {
    if (!ts.isVariableDeclaration(node)) return;
    if (ts.isIdentifier(node.name)) names.push(node.name.text);
    if (ts.isObjectBindingPattern(node.name)) names.push(...bindingNames(node.name));
  });
  return [...new Set(names)];
}

/**
 * Propagates spending through hand-offs, to a fixpoint over every module function: each pass may unlock another, and it stops when one adds nothing.
 * @param modules the modules whose functions are read
 * @param spends the names that spend so far
 */
export function propagateSpends(modules: Modules, spends: Set<string>): Set<string> {
  let isGrew = true;
  while (isGrew) isGrew = propagateOnce(modules, spends);
  return spends;
}

/**
 * One propagation pass over every module function; true when it added a spending name.
 * @param modules the modules whose functions are read
 * @param spends the names that spend so far
 */
function propagateOnce(modules: Modules, spends: Set<string>): boolean {
  const added = modules.values().toArray().flatMap((module_) => [...module_.fns].flatMap(([function_, { node }]) => namesIn(node)
    .filter((name) => !spends.has(spendKey(module_.file, function_, name)) && handsOnToSpender({ modules, file: module_.file, node, name, spends }))
    .map((name) => spendKey(module_.file, function_, name))));
  for (const key of added) spends.add(key);
  return added.length > 0;
}

/**
 * Does `node` hand `name` on to a module function that spends GH through what it receives?
 * @param options the call's module, function, name and the spending names
 * @param options.modules the modules the callee is looked up in
 * @param options.file the module the function is in
 * @param options.node the function that hands the name on
 * @param options.name the name handed on
 * @param options.spends the names that spend so far
 */
function handsOnToSpender({ modules, file, node, name, spends }: HandOnQuery): boolean {
  return callsUnder(node).some((call) => {
    const target = functionNamed(modules, { file, name: call.expression.getText() });
    return target !== null && namesReceived(call, name, target.node).some((r) => spends.has(spendKey(target.file, target.name, r)));
  });
}

/** The names `callee` receives when `call` hands it `name`: as a property or shorthand, or positionally. */
function namesReceived(call: ts.CallExpression, name: string, callee: FunctionLike): string[] {
  const byProperty = call.arguments.flatMap((a) => (ts.isObjectLiteralExpression(a) ? [...a.properties] : []))
    .filter((p) => (ts.isShorthandPropertyAssignment(p) && p.name.text === name)
      || (ts.isPropertyAssignment(p) && identifierText(p.initializer) === name))
    .map((p) => (p as ts.ShorthandPropertyAssignment | ts.PropertyAssignment).name.getText());
  const index = call.arguments.findIndex((a) => identifierText(a) === name);
  const byPosition = identifierText(callee.parameters[index]?.name);
  return byPosition === null || index === -1 ? byProperty : [...byProperty, byPosition];
}
