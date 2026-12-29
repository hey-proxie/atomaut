/**
 * The AST analysis behind the live default seam guard: every defaulted spawn seam of the tool's scripts, whether it is live, the carriers that reach a live seam, and every test call that reaches one uninjected.
 */
import ts from "typescript";

import { present } from "../../lib/present.ts";
import { homeOf, linksOf, starsOf } from "./name-homes.ts";
import type { Home, Links } from "./name-homes.types.ts";
import type { BindingElementSeamInput, BodyDeclarationInput, CallReach, Carrier, DestructuredSeamsInput, Finding, FunctionAt, FunctionLike, Functions, FunctionSeamInput, HandOnQuery, Module, Modules, NodeVisitor, NullishDeclarationInput, NullishSeamsInput, ParameterSeamInput, ReachOf, Seam, SeamSources, Source, TestCallFindings, TestScan } from "./seam-analysis.types.ts";

/** The one command name this guard is about, assembled so that this guard's own text never spells a spawn of it. */
export const GH = ["g", "h"].join("");

const parse = (source: Source) => ts.createSourceFile(source.path, source.text, ts.ScriptTarget.Latest, true,
  source.path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);
const lineOf = (sf: ts.SourceFile, node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
const hasExportModifier = (node: ts.Node) =>
  (ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Export) !== 0;
const isFunctionLike = (n: ts.Node): n is FunctionLike =>
  ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n);
const identifierText = (n: ts.Node | undefined) => (n !== undefined && ts.isIdentifier(n) ? n.text : null);

/** The calls that reach the machine itself: the real plugin deps, and the real `exec` they carry (A11-279). */
const LIVE_ROOTS = new Set(["realPluginDependencies", "realExec", "realExecAsync"]);

const bindingNames = (pattern: ts.ObjectBindingPattern) =>
  pattern.elements.map((element) => identifierText(element.name)).filter((n): n is string => n !== null);

const passesKeyByName = (argument: ts.Expression, key: string) => ts.isObjectLiteralExpression(argument)
  && argument.properties.some((p) => ts.isSpreadAssignment(p)
    || ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText() === key));

/** The names a function gives the object of seams its own caller handed it: passing one on injects whatever that caller injected. */
const HANDED_ON = /^(deps|dependencies|options|opts|collaborators)$/;

const spendKey = (file: string, function_: string, name: string) => `${file}::${function_}::${name}`;

/**
 * THE ANALYSIS, pure over the sources it is handed: every seam and whether it is live, every carrier, and every
 * test call that reaches a live seam without injecting it.
 * @param options the sources the analysis reads
 * @param options.scripts the tool's scripts
 * @param options.tests the tool's test files
 */
export function liveSeamFindings({ scripts, tests }: SeamSources) {
  const modules = modulesOf(scripts);
  const list = modules.values().toArray();
  const seams = list.flatMap((module_) => seamsOf(modules, module_));
  const spends = propagateSpends(modules, directSpends(list));
  classifySeams(seams, spends);
  const live = seams.filter((s) => s.live);
  const carriers = findCarriers(modules, live);
  return { seams, live, carriers, ...findTestCalls({ tests, modules, live, carriers }) };
}

function classifySeams(seams: Seam[], spends: Set<string>): void {
  for (const seam of seams) {
    seam.reach = reachAfterSpends(seam, spends);
    seam.live = spends.has(spendKey(seam.file, seam.fn, seam.key)) || seam.reach === "machine";
  }
}

function modulesOf(scripts: Source[]): Modules {
  return new Map(scripts.map((script) => {
    const sf = parse(script);
    const fns = topLevel(sf);
    return [script.path, { file: script.path, sf, fns, declares: (name) => fns.has(name), links: linksOf(sf, script.path), stars: starsOf(sf, script.path) }];
  }));
}

/**
 * A seam that spends gh is a gh seam, whatever else its default reaches, so the tree's "no live gh seam" assertion still sees it.
 * @param seam the seam, whose reach is kept unless it spends gh
 * @param spends the names that spend gh, by {@link spendKey}
 * @returns the seam's reach once spending is known
 */
function reachAfterSpends(seam: Seam, spends: Set<string>): Seam["reach"] {
  return spends.has(spendKey(seam.file, seam.fn, seam.key)) ? "gh" : seam.reach;
}

/**
 * Every test call to a live seam's function or a carrier, and which of them reach it uninjected.
 * @param given what the scan reads
 * @param given.tests the test files
 * @param given.scan the modules the tests import, and the live seams and carriers looked for
 */
function findTestCalls({ tests, ...scan }: TestScan): TestCallFindings {
  const findings: Finding[] = [];
  let examined = 0;
  for (const testFile of tests) examined += scanTestFile(testFile, scan, findings);
  return { findings, examined };
}

function scanTestFile(testFile: Source, scan: Omit<TestScan, "tests">, findings: Finding[]): number {
  const sf = parse(testFile);
  const imported = linksOf(sf, testFile.path);
  const reaches = callsUnder(sf).map((call) => ({ at: { test: testFile.path, line: lineOf(sf, call) }, reached: callReach(call, imported, scan) }));
  for (const { at, reached } of reaches) findings.push(...reached.uninjected.map((found) => ({ ...at, ...found })));
  return reaches.reduce((total, { reached }) => total + reached.examined, 0);
}

function callReach(call: ts.CallExpression, imported: Links, { modules, live, carriers }: Omit<TestScan, "tests">): CallReach {
  const link = imported.get(call.expression.getText());
  const target = link === undefined ? null : homeOf(modules, link);
  if (target === null) return { examined: 0, uninjected: [] };
  const seams = live.filter((s) => s.file === target.file && s.fn === target.name);
  const via = carriers.filter((k) => k.file === target.file && k.fn === target.name);
  return { examined: seams.length + via.length, uninjected: [
    ...seams.filter((s) => !injects(call, s)).map((s) => ({ fn: s.fn, via: `${s.key} (${s.shape})` })),
    ...via.map((k) => ({ fn: k.fn, via: `carrier of ${k.calls}` })),
  ] };
}

function callsUnder(node: ts.Node): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  const walk = (n: ts.Node) => { if (ts.isCallExpression(n)) out.push(n); ts.forEachChild(n, walk); };
  walk(node);
  return out;
}

/** Does `call` inject `seam`? A positional seam by its argument; an alias never; otherwise by key or a spread. */
function injects(call: ts.CallExpression, seam: Seam): boolean {
  if (seam.shape === "alias") return false;
  if (seam.shape === "positional") return call.arguments.length > (seam.index ?? 0);
  if (seam.shape === "nullish") {
    const argument = call.arguments[seam.index ?? 0];
    return argument !== undefined && (ts.isSpreadElement(argument) || HANDED_ON.test(identifierText(argument) ?? "") || passesKeyByName(argument, seam.key));
  }
  return call.arguments.some((a) => ts.isSpreadElement(a) || HANDED_ON.test(identifierText(a) ?? "")
    || passesKeyByName(a, seam.key));
}

/**
 * Callers in the same module that call a live seam's function without injecting it.
 * @param modules the modules, by path
 * @param live the live seams
 */
function findCarriers(modules: Map<string, Module>, live: Seam[]): Carrier[] {
  return live.flatMap((seam) => [...present(modules.get(seam.file), "the module the seam is in").fns]
    .filter(([function_, { node }]) => function_ !== seam.fn
      && callsUnder(node).some((c) => c.expression.getText() === seam.fn && !injects(c, seam)))
    .map(([function_]) => ({ file: seam.file, fn: function_, calls: seam.fn, key: seam.key })));
}

/**
 * Propagates spending through hand-offs, to a fixpoint over every module function: each pass may unlock another, and it stops when one adds nothing.
 * @param modules the modules whose functions are read
 * @param spends the names that spend so far
 */
function propagateSpends(modules: Modules, spends: Set<string>): Set<string> {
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

/**
 * The function a name means where it is used: its home and its node, or null for a name that is no function of the tool's.
 * @param modules the modules it is looked up in
 * @param from the name, and the module it is used in
 */
function functionNamed(modules: Modules, from: Home): FunctionAt | null {
  const home = homeOf(modules, from);
  if (home === null) return null;
  const { fns } = present(modules.get(home.file), "the module that declares the name");
  return { ...home, node: present(fns.get(home.name), "the function the name means").node };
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
 * Visits every node of a function's own body, not descending into nested functions.
 * @param function_ the function whose own body is visited
 * @param visit called with each node
 */
function eachOwnNode(function_: FunctionLike, visit: NodeVisitor): void {
  const walk = (n: ts.Node) => { visit(n); if (!isFunctionLike(n)) ts.forEachChild(n, walk); };
  if (function_.body) ts.forEachChild(function_.body, walk);
}

/**
 * The first pass: names a function calls with GH, and every name of a function that is itself a GH helper.
 * @param modules the modules whose functions are read
 */
function directSpends(modules: Module[]): Set<string> {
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
function spawnKind(function_: FunctionLike): string | null {
  let kind: string | null = null;
  for (const call of callsUnder(function_)) kind = kindAfterCall(call, kind);
  return kind;
}

function kindAfterCall(call: ts.CallExpression, kind: string | null): string | null {
  if (!/^(execFileSync|execSync|spawnSync|spawn|execFile)$/.test(call.expression.getText())) return kind;
  const first = call.arguments[0];
  return kind !== "generic" && first && ts.isStringLiteralLike(first) ? first.text : "generic";
}

function seamsOf(modules: Modules, module_: Module): Seam[] {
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

/** Whether `expression` is, or calls, something that reaches the machine: a live root, or a module function in `machine`. */
function reachesMachine(expression: ts.Expression, machine: Set<string>): boolean {
  const name = identifierText(expression);
  if (name !== null) return LIVE_ROOTS.has(name) || machine.has(name);
  const calls = ts.isCallExpression(expression) ? [expression, ...callsUnder(expression)] : callsUnder(expression);
  return calls.some((c) => LIVE_ROOTS.has(c.expression.getText()) || machine.has(c.expression.getText()));
}

/**
 * The module's functions that reach the machine: each that calls a live root, or a module function that does, to a fixpoint.
 * @param module_ the module whose functions are checked for reaching the machine
 */
function machineFunctions(module_: Module): Set<string> {
  const machine = new Set<string>();
  let isGrew = true;
  while (isGrew) isGrew = addMachineRound(module_, machine);
  return machine;
}

/**
 * The names this module imports for functions that reach the machine in the module that declares them.
 * @param modules the modules the names are looked up in
 * @param module_ the module that imports them
 */
function importedMachineNames(modules: Modules, module_: Module): string[] {
  return module_.links.keys().filter((name) => {
    const home = module_.declares(name) ? null : homeOf(modules, { file: module_.file, name });
    return home !== null && machineFunctions(present(modules.get(home.file), "the module that declares the name")).has(home.name);
  }).toArray();
}

function addMachineRound(module_: Module, machine: Set<string>): boolean {
  const added = [...module_.fns].filter(([function_, { node }]) => !machine.has(function_)
    && callsUnder(node).some((c) => LIVE_ROOTS.has(c.expression.getText()) || machine.has(c.expression.getText()))).map(([function_]) => function_);
  for (const function_ of added) machine.add(function_);
  return added.length > 0;
}

/**
 * A module's top-level callables, by name: function declarations and `const x = (...) =>` / function expressions.
 * @param sf the module's parsed source
 */
function topLevel(sf: ts.SourceFile): Functions {
  const listed = exportListNames(sf);
  const out: Functions = new Map();
  for (const st of sf.statements) addTopLevel(st, listed, out);
  return out;
}

function addTopLevel(st: ts.Statement, listed: Set<string>, out: Functions): void {
  if (ts.isFunctionDeclaration(st) && st.name) {
    out.set(st.name.text, { node: st, exported: hasExportModifier(st) || listed.has(st.name.text) });
  }
  if (!ts.isVariableStatement(st)) return;
  for (const declaration of st.declarationList.declarations) {
    const name = identifierText(declaration.name);
    if (name !== null && declaration.initializer && isFunctionLike(declaration.initializer)) {
      out.set(name, { node: declaration.initializer, exported: hasExportModifier(st) || listed.has(name) });
    }
  }
}

/**
 * Names listed in `export { a, b }` statements.
 * @param sf the module's parsed source
 */
function exportListNames(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const st of sf.statements) {
    if (!ts.isExportDeclaration(st) || !st.exportClause || !ts.isNamedExports(st.exportClause)) continue;
    for (const element of st.exportClause.elements) names.add((element.propertyName ?? element.name).text);
  }
  return names;
}
