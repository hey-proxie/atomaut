/** The seams a module's functions declare: a default in the parameters, a default or an alias in the body, and a `??` fallback to the machine. */
import ts from "typescript";

import { spawnKind } from "./gh-spending.ts";
import { importedMachineNames, LIVE_ROOTS, machineFunctions, reachesMachine } from "./machine-reach.ts";
import { functionNamed } from "./module-functions.ts";
import type { BindingElementSeamInput, BodyDeclarationInput, DestructuredSeamsInput, FunctionSeamInput, Module, Modules, NullishDeclarationInput, NullishSeamsInput, ParameterSeamInput, ReachOf, Seam } from "./seam-analysis.types.ts";
import { eachOwnNode, identifierText, lineOf } from "./source-syntax.ts";

export function seamsOf(modules: Modules, module_: Module): Seam[] {
  const machine = new Set([...machineFunctions(module_), ...importedMachineNames(modules, module_)]);
  const reachOf: ReachOf = (name) => {
    if (LIVE_ROOTS.has(name) || machine.has(name)) return "machine";
    const dflt = functionNamed(modules, { file: module_.file, name });
    return dflt === null || spawnKind(dflt.node) === null ? null : "gh";
  };
  return [...module_.fns].flatMap(([function_, { node }]) =>
    [...parameterSeams({ mod: module_, fn: function_, node, reachOf }), ...bodySeams({ mod: module_, fn: function_, node, reachOf }), ...nullishSeams({ mod: module_, fn: function_, node, machine })]);
}

/**
 * Seams declared in a function's parameter list: positional defaults and destructured defaults.
 * @param options the function and what its defaults reach
 * @param options.mod the module the function is in
 * @param options.fn the function's name
 * @param options.node the function
 * @param options.reachOf what a default name reaches
 */
function parameterSeams({ mod, fn, node, reachOf }: FunctionSeamInput): Seam[] {
  const seams: Seam[] = [];
  for (const [index, parameter] of node.parameters.entries()) seams.push(...parameterSeamsAt({ mod, fn, parameter, index, reachOf }));
  return seams;
}

function parameterSeamsAt({ mod, fn, parameter, index, reachOf }: ParameterSeamInput): Seam[] {
  const seams: Seam[] = [];
  const dflt = identifierText(parameter.initializer);
  const reach = dflt === null ? null : reachOf(dflt);
  if (dflt !== null && reach !== null && ts.isIdentifier(parameter.name)) {
    seams.push({ file: mod.file, fn, line: lineOf(mod.sf, parameter), key: parameter.name.text, dflt, shape: "positional", index, reach });
  }
  if (ts.isObjectBindingPattern(parameter.name)) seams.push(...destructuredSeams({ mod, fn, elements: parameter.name.elements, reachOf, shape: "destructured" }));
  return seams;
}

/**
 * The elements of a destructuring pattern whose default names a spawning function, as seams of the given shape.
 * @param options the destructuring's function and what its defaults reach
 * @param options.mod the module the function is in
 * @param options.fn the function's name
 * @param options.elements the pattern's elements
 * @param options.reachOf what a default name reaches
 * @param options.shape the shape of the seams
 */
function destructuredSeams({ mod, fn, elements, reachOf, shape }: DestructuredSeamsInput): Seam[] {
  const seams: Seam[] = [];
  for (const element of elements) {
    const seam = elementSeam({ mod, fn, el: element, reachOf, shape });
    if (seam !== null) seams.push(seam);
  }
  return seams;
}

function elementSeam({ mod, fn, el, reachOf, shape }: BindingElementSeamInput): Seam | null {
  const dflt = identifierText(el.initializer);
  const key = identifierText(el.name);
  const reach = dflt === null ? null : reachOf(dflt);
  if (dflt === null || key === null || reach === null) return null;
  return { file: mod.file, fn, line: lineOf(mod.sf, el), key, dflt, shape, reach };
}

/**
 * Seams declared in a function's body: a default destructured from a parameter, and a plain alias.
 * @param options the function and what its defaults reach
 * @param options.mod the module the function is in
 * @param options.fn the function's name
 * @param options.node the function
 * @param options.reachOf what a default name reaches
 */
function bodySeams({ mod, fn, node, reachOf }: FunctionSeamInput): Seam[] {
  const seams: Seam[] = [];
  const parameters = node.parameters.map((p) => identifierText(p.name)).filter((n): n is string => n !== null);
  eachOwnNode(node, (descendant) => addBodySeams({ mod, fn, descendant, params: parameters, reachOf }, seams));
  return seams;
}

function addBodySeams({ mod, fn, descendant, params, reachOf }: BodyDeclarationInput, seams: Seam[]): void {
  if (!ts.isVariableDeclaration(descendant)) return;
  const source = identifierText(descendant.initializer);
  if (source === null) return;
  const reach = reachOf(source);
  if (reach !== null && ts.isIdentifier(descendant.name)) {
    seams.push({ file: mod.file, fn, line: lineOf(mod.sf, descendant), key: descendant.name.text, dflt: source, shape: "alias", reach });
  }
  if (!ts.isObjectBindingPattern(descendant.name) || !params.includes(source)) return;
  seams.push(...destructuredSeams({ mod, fn, elements: descendant.name.elements, reachOf, shape: "body-destructured" }));
}

/**
 * A11-279: `<positional parameter>.<key> ?? <machine default>` in a function's own body, the shape `writePlan`'s `deps.outgoing ?? loadOutgoing` is.
 * @param options the function and the machine's functions
 * @param options.mod the module the function is in
 * @param options.fn the function's name
 * @param options.node the function
 * @param options.machine the module's functions that reach the machine
 */
function nullishSeams({ mod, fn, node, machine }: NullishSeamsInput): Seam[] {
  const seams: Seam[] = [];
  const parameters = node.parameters.map((p) => identifierText(p.name));
  eachOwnNode(node, (descendant) => addNullishSeam({ mod, fn, descendant, params: parameters, machine }, seams));
  return seams;
}

function addNullishSeam({ mod, fn, descendant, params, machine }: NullishDeclarationInput, seams: Seam[]): void {
  if (!ts.isBinaryExpression(descendant) || descendant.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken || !ts.isPropertyAccessExpression(descendant.left)) return;
  const index = params.indexOf(identifierText(descendant.left.expression));
  if (index === -1 || !reachesMachine(descendant.right, machine)) return;
  seams.push({ file: mod.file, fn, line: lineOf(mod.sf, descendant), key: descendant.left.name.text, dflt: descendant.right.getText(), shape: "nullish", index, reach: "machine" });
}
