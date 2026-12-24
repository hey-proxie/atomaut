/**
 * The AST analysis behind the live default seam guard: every defaulted spawn seam of the tool's scripts, whether it is live, the carriers that reach a live seam, and every test call that reaches one uninjected.
 */
import ts from "typescript";
import { dirname, join, normalize } from "node:path";

/** The one command name this guard is about, assembled so that this guard's own text never spells a spawn of it. */
export const GH = ["g", "h"].join("");

type Source = { path: string; text: string };
type FunctionLike = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;
type Functions = Map<string, { node: FunctionLike; exported: boolean }>;
type Module = { file: string; sf: ts.SourceFile; fns: Functions };
type Seam = {
  file: string; fn: string; line: number; key: string; dflt: string;
  shape: "destructured" | "positional" | "body-destructured" | "alias" | "nullish"; index?: number; live?: boolean;
  /** What the default reaches: `gh` through a spawn (live when it spends it), or the machine through a live root (always live). */
  reach: "gh" | "machine";
};
type Carrier = { file: string; fn: string; calls: string; key: string };
type Finding = { test: string; line: number; fn: string; via: string };
type Imported = Map<string, { file: string; name: string }>;

const parse = (source: Source) => ts.createSourceFile(source.path, source.text, ts.ScriptTarget.Latest, true,
  source.path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);
const lineOf = (sf: ts.SourceFile, node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
const hasExportModifier = (node: ts.Node) =>
  (ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Export) !== 0;
const isFunctionLike = (n: ts.Node): n is FunctionLike =>
  ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n);
const identifierText = (n: ts.Node | undefined) => (n !== undefined && ts.isIdentifier(n) ? n.text : null);

/** The calls that reach the machine itself: the real plugin deps, and the real `exec` they carry (A11-279). */
const LIVE_ROOTS = new Set(["realPluginDeps", "realExec", "realExecAsync"]);

const bindingNames = (pattern: ts.ObjectBindingPattern) =>
  pattern.elements.map((e) => identifierText(e.name)).filter((n): n is string => n !== null);

const passesKeyByName = (arg: ts.Expression, key: string) => ts.isObjectLiteralExpression(arg)
  && arg.properties.some((p) => ts.isSpreadAssignment(p)
    || ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText() === key));

/** What a default named `name` reaches: the machine through a live root, `gh` (or any program) through a module function that spawns, or nothing (null). */
type ReachOf = (name: string) => Seam["reach"] | null;

const spendKey = (file: string, fn: string, name: string) => `${file}::${fn}::${name}`;

/**
 * THE ANALYSIS, pure over the sources it is handed: every seam and whether it is live, every carrier, and every
 * test call that reaches a live seam without injecting it.
 * @param options the sources the analysis reads
 * @param options.scripts the tool's scripts
 * @param options.tests the tool's test files
 */
export function liveSeamFindings({ scripts, tests }: { scripts: Source[]; tests: Source[] }) {
  const modules = modulesOf(scripts);
  const list = [...modules.values()];
  const seams = list.flatMap(seamsOf);
  const spends = propagateSpends(list, directSpends(list));
  classifySeams(seams, spends);
  const live = seams.filter((s) => s.live);
  const carriers = findCarriers(modules, live);
  return { seams, live, carriers, ...findTestCalls(tests, live, carriers) };
}

function classifySeams(seams: Seam[], spends: Set<string>): void {
  for (const seam of seams) {
    seam.reach = reachAfterSpends(seam, spends);
    seam.live = spends.has(spendKey(seam.file, seam.fn, seam.key)) || seam.reach === "machine";
  }
}

function modulesOf(scripts: Source[]): Map<string, Module> {
  return new Map(scripts.map((script) => {
    const sf = parse(script);
    return [script.path, { file: script.path, sf, fns: topLevel(sf) }];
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
 * @param tests the test files
 * @param live the live seams
 * @param carriers the functions that call a live seam's function without injecting it
 */
function findTestCalls(tests: Source[], live: Seam[], carriers: Carrier[]): { findings: Finding[]; examined: number } {
  const findings: Finding[] = [];
  let examined = 0;
  for (const testFile of tests) examined += scanTestFile({ testFile, live, carriers, findings });
  return { findings, examined };
}

function scanTestFile({ testFile, live, carriers, findings }: { testFile: Source; live: Seam[]; carriers: Carrier[]; findings: Finding[] }): number {
  const sf = parse(testFile);
  const imported = importsOf(sf, testFile.path);
  let examined = 0;
  callsUnder(sf).forEach((call) => {
    examined += scanCall({ call, sf, testFile, imported, live, carriers, findings });
  });
  return examined;
}

function scanCall({ call, sf, testFile, imported, live, carriers, findings }: { call: ts.CallExpression; sf: ts.SourceFile; testFile: Source; imported: Imported; live: Seam[]; carriers: Carrier[]; findings: Finding[] }): number {
  const target = imported.get(call.expression.getText());
  if (!target) return 0;
  const seams = live.filter((s) => s.file === target.file && s.fn === target.name);
  const via = carriers.filter((k) => k.file === target.file && k.fn === target.name);
  seams.filter((s) => !injects(call, s)).forEach((seam) => findings.push({ test: testFile.path, line: lineOf(sf, call), fn: seam.fn, via: `${seam.key} (${seam.shape})` }));
  via.forEach((k) => findings.push({ test: testFile.path, line: lineOf(sf, call), fn: k.fn, via: `carrier of ${k.calls}` }));
  return seams.length + via.length;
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
    const arg = call.arguments[seam.index ?? 0];
    return arg !== undefined && (ts.isSpreadElement(arg) || /^(deps|options|opts)$/.test(identifierText(arg) ?? "") || passesKeyByName(arg, seam.key));
  }
  return call.arguments.some((a) => ts.isSpreadElement(a) || /^(deps|options|opts)$/.test(identifierText(a) ?? "")
    || passesKeyByName(a, seam.key));
}

/**
 * A test's relative named imports: local name -> the repo-relative file and exported name.
 * @param sf the test file's parsed source
 * @param testPath the test file's path
 */
function importsOf(sf: ts.SourceFile, testPath: string): Imported {
  const imported: Imported = new Map();
  for (const st of sf.statements) addImportsOf(st, testPath, imported);
  return imported;
}

function addImportsOf(st: ts.Statement, testPath: string, imported: Imported): void {
  const bindings = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : undefined;
  if (!bindings || !ts.isNamedImports(bindings)) return;
  const spec = (st as ts.ImportDeclaration).moduleSpecifier.getText().slice(1, -1);
  if (!spec.startsWith(".")) return;
  const file = normalize(join(dirname(testPath), spec));
  for (const e of bindings.elements) imported.set(e.name.text, { file, name: (e.propertyName ?? e.name).text });
}

/**
 * Callers in the same module that call a live seam's function without injecting it.
 * @param modules the modules, by path
 * @param live the live seams
 */
function findCarriers(modules: Map<string, Module>, live: Seam[]): Carrier[] {
  return live.flatMap((seam) => [...modules.get(seam.file)!.fns]
    .filter(([fn, { node }]) => fn !== seam.fn
      && callsUnder(node).some((c) => c.expression.getText() === seam.fn && !injects(c, seam)))
    .map(([fn]) => ({ file: seam.file, fn, calls: seam.fn, key: seam.key })));
}

/**
 * Propagates spending through hand-offs, to a fixpoint over every module function: each pass may unlock another, and it stops when one adds nothing.
 * @param modules the modules whose functions are read
 * @param spends the names that spend so far
 */
function propagateSpends(modules: Module[], spends: Set<string>): Set<string> {
  let grew = true;
  while (grew) grew = propagateOnce(modules, spends);
  return spends;
}

/**
 * One propagation pass over every module function; true when it added a spending name.
 * @param modules the modules whose functions are read
 * @param spends the names that spend so far
 */
function propagateOnce(modules: Module[], spends: Set<string>): boolean {
  const added = modules.flatMap((mod) => [...mod.fns].flatMap(([fn, { node }]) => namesIn(node)
    .filter((name) => !spends.has(spendKey(mod.file, fn, name)) && handsOnToSpender({ mod, node, name, spends }))
    .map((name) => spendKey(mod.file, fn, name))));
  for (const key of added) spends.add(key);
  return added.length > 0;
}

/**
 * Does `node` hand `name` on to a module function that spends GH through what it receives?
 * @param options the call's module, function, name and the spending names
 * @param options.mod the module the function is in
 * @param options.node the function that hands the name on
 * @param options.name the name handed on
 * @param options.spends the names that spend so far
 */
function handsOnToSpender({ mod, node, name, spends }: { mod: Module; node: FunctionLike; name: string; spends: Set<string> }): boolean {
  return callsUnder(node).some((call) => {
    const callee = call.expression.getText();
    const target = mod.fns.get(callee);
    if (!target) return false;
    const received = namesReceived(call, name, target.node);
    return received.some((r) => spends.has(spendKey(mod.file, callee, r)));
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
  return byPosition === null || index < 0 ? byProperty : [...byProperty, byPosition];
}

/**
 * Every name a function can spend a spawn through: its parameters and its own local bindings.
 * @param fn the function
 */
function namesIn(fn: FunctionLike): string[] {
  const names = fn.parameters.flatMap((p) => (ts.isObjectBindingPattern(p.name) ? bindingNames(p.name)
    : ts.isIdentifier(p.name) ? [p.name.text] : []));
  eachOwnNode(fn, (node) => {
    if (!ts.isVariableDeclaration(node)) return;
    if (ts.isIdentifier(node.name)) names.push(node.name.text);
    if (ts.isObjectBindingPattern(node.name)) names.push(...bindingNames(node.name));
  });
  return [...new Set(names)];
}

/**
 * Visits every node of a function's own body, not descending into nested functions.
 * @param fn the function
 * @param visit called with each node
 */
function eachOwnNode(fn: FunctionLike, visit: (n: ts.Node) => void): void {
  const walk = (n: ts.Node) => { visit(n); if (!isFunctionLike(n)) ts.forEachChild(n, walk); };
  if (fn.body) ts.forEachChild(fn.body, walk);
}

/**
 * The first pass: names a function calls with GH, and every name of a function that is itself a GH helper.
 * @param modules the modules whose functions are read
 */
function directSpends(modules: Module[]): Set<string> {
  return new Set(modules.flatMap(({ file, fns }) => [...fns].flatMap(([fn, { node }]) =>
    directlySpendingNames(node).map((name) => spendKey(file, fn, name)))));
}

/**
 * The names a function spends GH through directly: all of them for a GH helper, else each name it calls with GH.
 * @param node the function
 */
function directlySpendingNames(node: FunctionLike): string[] {
  if (spawnKind(node) === GH) return namesIn(node);
  const ghCalls = callsUnder(node).filter((c) => c.arguments[0] !== undefined
    && ts.isStringLiteralLike(c.arguments[0]) && c.arguments[0].text === GH).map((c) => c.expression.getText());
  return namesIn(node).filter((name) => ghCalls.includes(name));
}

/**
 * What a helper spawns: the literal command, "generic" when the command is its argument, or null for none.
 * @param fn the helper
 */
function spawnKind(fn: FunctionLike): string | null {
  let kind: string | null = null;
  for (const call of callsUnder(fn)) kind = kindAfterCall(call, kind);
  return kind;
}

function kindAfterCall(call: ts.CallExpression, kind: string | null): string | null {
  if (!/^(execFileSync|execSync|spawnSync|spawn|execFile)$/.test(call.expression.getText())) return kind;
  const first = call.arguments[0];
  return first && ts.isStringLiteralLike(first) && kind !== "generic" ? first.text : "generic";
}

function seamsOf(mod: Module): Seam[] {
  const machine = machineFunctions(mod);
  const reachOf: ReachOf = (name) => (LIVE_ROOTS.has(name) || machine.has(name) ? "machine"
    : mod.fns.has(name) && spawnKind(mod.fns.get(name)!.node) !== null ? "gh" : null);
  return [...mod.fns].flatMap(([fn, { node }]) =>
    [...parameterSeams({ mod, fn, node, reachOf }), ...bodySeams({ mod, fn, node, reachOf }), ...nullishSeams({ mod, fn, node, machine })]);
}

/**
 * Seams declared in a function's parameter list: positional defaults and destructured defaults.
 * @param options the function and what its defaults reach
 * @param options.mod the module the function is in
 * @param options.fn the function's name
 * @param options.node the function
 * @param options.reachOf what a default name reaches
 */
function parameterSeams({ mod, fn, node, reachOf }: { mod: Module; fn: string; node: FunctionLike; reachOf: ReachOf }): Seam[] {
  const seams: Seam[] = [];
  node.parameters.forEach((parameter, index) => seams.push(...parameterSeamsAt({ mod, fn, parameter, index, reachOf })));
  return seams;
}

function parameterSeamsAt({ mod, fn, parameter, index, reachOf }: { mod: Module; fn: string; parameter: ts.ParameterDeclaration; index: number; reachOf: ReachOf }): Seam[] {
  const seams: Seam[] = [];
  const dflt = identifierText(parameter.initializer);
  const reach = dflt === null ? null : reachOf(dflt);
  if (ts.isIdentifier(parameter.name) && dflt !== null && reach !== null) {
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
function destructuredSeams({ mod, fn, elements, reachOf, shape }: { mod: Module; fn: string; elements: ts.NodeArray<ts.BindingElement>; reachOf: ReachOf; shape: Seam["shape"] }): Seam[] {
  const seams: Seam[] = [];
  for (const el of elements) {
    const seam = elementSeam({ mod, fn, el, reachOf, shape });
    if (seam !== null) seams.push(seam);
  }
  return seams;
}

function elementSeam({ mod, fn, el, reachOf, shape }: { mod: Module; fn: string; el: ts.BindingElement; reachOf: ReachOf; shape: Seam["shape"] }): Seam | null {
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
function bodySeams({ mod, fn, node, reachOf }: { mod: Module; fn: string; node: FunctionLike; reachOf: ReachOf }): Seam[] {
  const seams: Seam[] = [];
  const params = node.parameters.map((p) => identifierText(p.name)).filter((n): n is string => n !== null);
  eachOwnNode(node, (descendant) => addBodySeams({ mod, fn, descendant, params, reachOf }, seams));
  return seams;
}

function addBodySeams({ mod, fn, descendant, params, reachOf }: { mod: Module; fn: string; descendant: ts.Node; params: string[]; reachOf: ReachOf }, seams: Seam[]): void {
  if (!ts.isVariableDeclaration(descendant)) return;
  const source = identifierText(descendant.initializer);
  if (source === null) return;
  const reach = reachOf(source);
  if (ts.isIdentifier(descendant.name) && reach !== null) {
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
function nullishSeams({ mod, fn, node, machine }: { mod: Module; fn: string; node: FunctionLike; machine: Set<string> }): Seam[] {
  const seams: Seam[] = [];
  const params = node.parameters.map((p) => identifierText(p.name));
  eachOwnNode(node, (descendant) => addNullishSeam({ mod, fn, descendant, params, machine }, seams));
  return seams;
}

function addNullishSeam({ mod, fn, descendant, params, machine }: { mod: Module; fn: string; descendant: ts.Node; params: (string | null)[]; machine: Set<string> }, seams: Seam[]): void {
  if (!ts.isBinaryExpression(descendant) || descendant.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken || !ts.isPropertyAccessExpression(descendant.left)) return;
  const index = params.indexOf(identifierText(descendant.left.expression));
  if (index < 0 || !reachesMachine(descendant.right, machine)) return;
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
 * @param mod the module
 */
function machineFunctions(mod: Module): Set<string> {
  const machine = new Set<string>();
  let grew = true;
  while (grew) grew = addMachineRound(mod, machine);
  return machine;
}

function addMachineRound(mod: Module, machine: Set<string>): boolean {
  const added = [...mod.fns].filter(([fn, { node }]) => !machine.has(fn)
    && callsUnder(node).some((c) => LIVE_ROOTS.has(c.expression.getText()) || machine.has(c.expression.getText()))).map(([fn]) => fn);
  for (const fn of added) machine.add(fn);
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
  st.declarationList.declarations.forEach((declaration) => {
    const name = identifierText(declaration.name);
    if (name === null || !declaration.initializer || !isFunctionLike(declaration.initializer)) return;
    out.set(name, { node: declaration.initializer, exported: hasExportModifier(st) || listed.has(name) });
  });
}

/**
 * Names listed in `export { a, b }` statements.
 * @param sf the module's parsed source
 */
function exportListNames(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const st of sf.statements) {
    if (!ts.isExportDeclaration(st) || !st.exportClause || !ts.isNamedExports(st.exportClause)) continue;
    for (const e of st.exportClause.elements) names.add((e.propertyName ?? e.name).text);
  }
  return names;
}
