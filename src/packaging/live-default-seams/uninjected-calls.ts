/** Who reaches a live seam without injecting it: the carriers in the seam's own module, and each test call. */
import ts from "typescript";

import { present } from "../../lib/present.ts";
import { homeOf, linksOf } from "./name-homes.ts";
import type { Links } from "./name-homes.types.ts";
import type { CallReach, Carrier, Finding, Module, Seam, Source, TestCallFindings, TestScan } from "./seam-analysis.types.ts";
import { callsUnder, identifierText, lineOf, parse } from "./source-syntax.ts";

/**
 * Every test call to a live seam's function or a carrier, and which of them reach it uninjected.
 * @param given what the scan reads
 * @param given.tests the test files
 * @param given.scan the modules the tests import, and the live seams and carriers looked for
 */
export function findTestCalls({ tests, ...scan }: TestScan): TestCallFindings {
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

const passesKeyByName = (argument: ts.Expression, key: string) => ts.isObjectLiteralExpression(argument)
  && argument.properties.some((p) => ts.isSpreadAssignment(p)
    || ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText() === key));

/** The names a function gives the object of seams its own caller handed it: passing one on injects whatever that caller injected. */
const HANDED_ON = /^(deps|dependencies|options|opts|collaborators)$/;

/**
 * Callers in the same module that call a live seam's function without injecting it.
 * @param modules the modules, by path
 * @param live the live seams
 */
export function findCarriers(modules: Map<string, Module>, live: Seam[]): Carrier[] {
  return live.flatMap((seam) => [...present(modules.get(seam.file), "the module the seam is in").fns]
    .filter(([function_, { node }]) => function_ !== seam.fn
      && callsUnder(node).some((c) => c.expression.getText() === seam.fn && !injects(c, seam)))
    .map(([function_]) => ({ file: seam.file, fn: function_, calls: seam.fn, key: seam.key })));
}
