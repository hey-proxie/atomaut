/**
 * What a file hands one parameter of its own functions, and whether that is all of it; and what a function answers (HEY-298).
 *
 * @module
 */
import ts from "typescript";

import type { Given } from "./given-values.types.ts";

const NOTHING_KNOWN: Given = { values: [], complete: false };

/**
 * What the file hands the parameter `declaration`, read with its `checker`: its default, the argument at its place in each call of its function, what a local helper calls a callback with, or
 * the array a callback runs over. `complete` says nothing else can fill it: the function is not exported, and every use of its name is a call.
 */
export function givenTo(checker: ts.TypeChecker, declaration: ts.ParameterDeclaration): Given {
  const function_ = declaration.parent;
  const place = function_.parameters.indexOf(declaration);
  const fallback = declaration.initializer === undefined ? [] : [declaration.initializer];
  const found = fromCalls(checker, function_, place);
  const complete = found.complete && declaration.dotDotDotToken === undefined;
  return { values: [...fallback, ...found.values], complete };
}

/**
 * The expressions the function `function_` answers: an arrow's body, or each `return` in its block (not a nested function's).
 * @param function_ the function whose answers these are
 */
export function returnedBy(function_: ts.FunctionLikeDeclaration): ts.Expression[] {
  if (function_.body === undefined) return [];
  return ts.isBlock(function_.body) ? returnedIn(function_.body) : [function_.body];
}

/** The expression of each `return` at or under `node`. */
function returnedIn(node: ts.Node): ts.Expression[] {
  if (ts.isFunctionLike(node)) return [];
  if (ts.isReturnStatement(node)) return node.expression === undefined ? [] : [node.expression];
  const found: ts.Expression[] = [];
  ts.forEachChild(node, (child) => void found.push(...returnedIn(child)));
  return found;
}

/**
 * What fills the parameter at `place` of `function_`, as `checker` reads it.
 * @param checker the type checker that reads the calls
 * @param function_ the function the parameter belongs to
 * @param place the position of the parameter
 */
function fromCalls(checker: ts.TypeChecker, function_: ts.SignatureDeclaration, place: number): Given {
  const name = nameOf(function_);
  if (name !== undefined) return argumentsOfEveryCall(checker, name, place);
  const call = function_.parent;
  if (!ts.isCallExpression(call)) return NOTHING_KNOWN;
  const helper = calledParameter(checker, call, function_);
  if (helper !== undefined) return argumentsOfEveryCall(checker, helper, place);
  return { values: ts.isPropertyAccessExpression(call.expression) ? [call.expression.expression] : [], complete: false };
}

/**
 * The name `function_` is called by: a declaration's own, or the `const` it is bound to.
 * @param function_ the declaration or call whose name is read
 */
function nameOf(function_: ts.SignatureDeclaration): ts.Identifier | undefined {
  if (ts.isFunctionDeclaration(function_)) return function_.name;
  const bound = ts.isVariableDeclaration(function_.parent) ? function_.parent.name : undefined;
  return bound !== undefined && ts.isIdentifier(bound) ? bound : undefined;
}

/** For `helper(callback)` with `helper` a function of this file: the name of its parameter that takes the `callback` of the `call`, as `checker` reads it. */
function calledParameter(checker: ts.TypeChecker, call: ts.CallExpression, callback: ts.Node): ts.Identifier | undefined {
  const at = call.arguments.indexOf(callback as ts.Expression);
  const name = at === -1 ? undefined : calledFunction(checker, call)?.parameters[at]?.name;
  return name !== undefined && ts.isIdentifier(name) ? name : undefined;
}

/** The function of this file that `call` calls by name, as `checker` reads it. */
function calledFunction(checker: ts.TypeChecker, call: ts.CallExpression): ts.SignatureDeclaration | undefined {
  const declared = ts.isIdentifier(call.expression) ? checker.getSymbolAtLocation(call.expression)?.valueDeclaration : undefined;
  const helper = declared !== undefined && ts.isVariableDeclaration(declared) ? declared.initializer : declared;
  return helper !== undefined && ts.isFunctionLike(helper) ? helper : undefined;
}

/** The argument at `place` of each call of the function `name`, as `checker` reads it. */
function argumentsOfEveryCall(checker: ts.TypeChecker, name: ts.Identifier, place: number): Given {
  const symbol = checker.getSymbolAtLocation(name);
  const uses = usesOf(name.getSourceFile(), name).filter((use) => checker.getSymbolAtLocation(use) === symbol);
  const calls = uses.map((use) => use.parent).filter((parent, at): parent is ts.CallExpression => isPlainCallOf(parent, uses[at]));
  const isComplete = symbol !== undefined && !isExported(name) && calls.length > 0 && calls.length === uses.length;
  return { values: calls.flatMap((call) => call.arguments.slice(place, place + 1)), complete: isComplete };
}

const isPlainCallOf = (node: ts.Node, callee: ts.Node): boolean => ts.isCallExpression(node) && node.expression === callee && !node.arguments.some(ts.isSpreadElement);

/** Every identifier at or under `node` spelled as `name` is, other than `name` itself. */
function usesOf(node: ts.Node, name: ts.Identifier): ts.Identifier[] {
  const found: ts.Identifier[] = node !== name && ts.isIdentifier(node) && node.text === name.text ? [node] : [];
  ts.forEachChild(node, (child) => void found.push(...usesOf(child, name)));
  return found;
}

/** Whether `name` is a declaration other files can reach. */
function isExported(name: ts.Identifier): boolean {
  const statement = ts.findAncestor(name, (node) => ts.isVariableStatement(node) || ts.isFunctionDeclaration(node));
  if (statement === undefined || !ts.canHaveModifiers(statement)) return false;
  return ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}
