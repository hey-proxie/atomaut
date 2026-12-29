/** Which of a module's functions and imported names reach the machine: the real plugin deps and the real `exec`. */
import ts from "typescript";

import { present } from "../../lib/present.ts";
import { homeOf } from "./name-homes.ts";
import type { Module, Modules } from "./seam-analysis.types.ts";
import { callsUnder, identifierText } from "./source-syntax.ts";

/** The calls that reach the machine itself: the real plugin deps, and the real `exec` they carry (A11-279). */
export const LIVE_ROOTS = new Set(["realPluginDependencies", "realExec", "realExecAsync"]);

/**
 * The names this module imports for functions that reach the machine in the module that declares them.
 * @param modules the modules the names are looked up in
 * @param module_ the module that imports them
 */
export function importedMachineNames(modules: Modules, module_: Module): string[] {
  return module_.links.keys().filter((name) => {
    const home = module_.declares(name) ? null : homeOf(modules, { file: module_.file, name });
    return home !== null && machineFunctions(present(modules.get(home.file), "the module that declares the name")).has(home.name);
  }).toArray();
}

/**
 * The module's functions that reach the machine: each that calls a live root, or a module function that does, to a fixpoint.
 * @param module_ the module whose functions are checked for reaching the machine
 */
export function machineFunctions(module_: Module): Set<string> {
  const machine = new Set<string>();
  let isGrew = true;
  while (isGrew) isGrew = addMachineRound(module_, machine);
  return machine;
}

function addMachineRound(module_: Module, machine: Set<string>): boolean {
  const added = [...module_.fns].filter(([function_, { node }]) => !machine.has(function_)
    && callsUnder(node).some((c) => LIVE_ROOTS.has(c.expression.getText()) || machine.has(c.expression.getText()))).map(([function_]) => function_);
  for (const function_ of added) machine.add(function_);
  return added.length > 0;
}

/** Whether `expression` is, or calls, something that reaches the machine: a live root, or a module function in `machine`. */
export function reachesMachine(expression: ts.Expression, machine: Set<string>): boolean {
  const name = identifierText(expression);
  if (name !== null) return LIVE_ROOTS.has(name) || machine.has(name);
  const calls = ts.isCallExpression(expression) ? [expression, ...callsUnder(expression)] : callsUnder(expression);
  return calls.some((c) => LIVE_ROOTS.has(c.expression.getText()) || machine.has(c.expression.getText()));
}
