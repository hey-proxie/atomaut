/** HEY-439: each kind of fault, with the source before and after */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Hunk } from "../index/fault-making.types.ts";
import { emittedOf, faultsOf, withFault } from "./faults.ts";

/** A diff that added every line of `source`. */
const added = (source: string): Hunk[] => [{ from: 1, to: source.split("\n").length, removed: "" }];

/** The texts `source`, at `path`, becomes with each fault of the lines in `hunks`. */
const broken = (source: string, path = "src/a.ts", hunks = added(source)): Record<string, string> =>
  Object.fromEntries(faultsOf(path, source, hunks).map((fault) => [fault.words, withFault(source, fault)]));

test("HEY-439: a condition is inverted, in an if, a ternary and beside && and ||", () => {
  assert.equal(broken("if (ready) go();")["invert `ready`"], "if (!(ready)) go();");
  assert.equal(broken("const a = !ready ? 2 : 3;")["invert `!ready`"], "const a = ready ? 2 : 3;");
  assert.equal(broken("const a = left && right;")["invert `left`"], "const a = !(left) && right;");
  assert.equal(broken("const a = left || right;")["invert `left`"], "const a = !(left) || right;");
});

test("HEY-439: a comparison is inverted, and a limit moves by one", () => {
  const faults = broken("const a = size > limit;");
  assert.equal(faults["invert `size > limit`"], "const a = size <= limit;");
  assert.equal(faults["move the limit: `>` to `>=` in `size > limit`"], "const a = size >= limit;");
  assert.equal(broken('const a = os !== "linux";')['invert `os !== "linux"`'], 'const a = os === "linux";');
});

test("HEY-439: a guard that returns, throws or continues is dropped, and an if that does something else is not", () => {
  assert.equal(broken("function f(x) { if (x) return; g(); }")["drop the guard `if (x)`"], "function f(x) { {} g(); }");
  assert.equal(broken("function f(x) { if (x) { throw x; } }")["drop the guard `if (x)`"], "function f(x) { {} }");
  assert.equal(broken("for (;;) { if (x) continue; }")["drop the guard `if (x)`"], "for (;;) { {} }");
  assert.equal(broken("if (x) g();")["drop the guard `if (x)`"], undefined);
});

test("HEY-439: one operand of &&, || and ?? is dropped, and each of a chain by itself", () => {
  const faults = broken("const a = first || second || third;");
  assert.equal(faults["drop `second` from `||`"], "const a = first || third;");
  assert.equal(faults["drop `first` from `||`"], "const a = second || third;");
  assert.equal(faults["drop `third` from `||`"], "const a = first || second;");
  assert.equal(faults["drop `first || second` from `||`"], undefined);
  assert.equal(broken("const a = given ?? own;")["drop `given` from `??`"], "const a = own;");
});

test("HEY-439: the last argument of a call is dropped, the only one when the function here takes it as optional", () => {
  assert.equal(broken("run(a, b);")["drop the argument `b` of `run`"], "run(a);");
  assert.equal(broken("run(a);")["drop the argument `a` of `run`"], undefined);
  assert.match(broken("function run(a = 1) {}\nrun(b);")["drop the argument `b` of `run`"], /\nrun\(\);$/);
});

test("HEY-439: a parameter or destructured default is made to apply always", () => {
  const binding = broken("const f = ({ version = own }) => version;")["always apply the default of `version`"];
  assert.equal(binding, "const f = ({ __breakCheckAbsent__: version = own }) => version;");
  assert.equal(broken("function f(a = own) { return a; }")["always apply the default of `a`"], "function f(a = own) { a = own; return a; }");
  assert.equal(broken("const f = (a = own) => a;")["always apply the default of `a`"], "const f = (a = own) => { a = own; return (a); };");
});

test("HEY-439: a boolean is flipped and a number moves by one", () => {
  assert.equal(broken("const a = true;")["`true` to `false` in `a = true`"], "const a = false;");
  assert.equal(broken("const a = 5_000;")["`5_000` to `5001` in `a = 5_000`"], "const a = 5001;");
  assert.equal(broken("const a = list[0];")["`0` to `1` in `list[0]`"], undefined);
});

test("HEY-439: one member of an array and one property of an object are dropped", () => {
  assert.equal(broken('const a = ["x", "y"];')['drop `"x"` from the list'], 'const a = ["y"];');
  assert.equal(broken('const a = ["x", "y"];')['drop `"y"` from the list'], 'const a = ["x"];');
  assert.equal(broken("const a = { x, y: 'z' };")["drop `y: 'z'` from the object"], "const a = { x };");
});

test("HEY-439: a changed line yields faults only for its new nodes", () => {
  const source = 'const a = ["one", "two", "three"];';
  const words = Object.keys(broken(source, "src/a.ts", [{ from: 1, to: 1, removed: 'const a = ["one"];\n' }]));
  assert.deepEqual(words, ['drop `"two"` from the list', 'drop `"three"` from the list']);
  assert.deepEqual(broken("const a = 1;\nconst b = 2;", "src/a.ts", [{ from: 2, to: 2, removed: "" }]), { "`2` to `3` in `b = 2`": "const a = 1;\nconst b = 3;" });
});

test("HEY-439: nothing is broken in a type, an import or an export list", () => {
  assert.deepEqual(broken('import { a, b } from "./x.ts";\nexport { a, b };\ntype T = { n: 1 | 2 };\ninterface I { on: true }'), {});
});

test("HEY-439: in a test file only a condition outside a test's body is broken, never an assertion", () => {
  const source = 'const skip = os !== "linux";\ntest("t", { skip }, () => { if (a) go(); });\nassert.ok(b === 1);';
  assert.deepEqual(Object.keys(broken(source, "src/a.test.ts")), ['invert `os !== "linux"`']);
});

test("HEY-439: types, comments and layout emit the same, and a changed value does not", () => {
  const before = "export const a = (b: number) => b;";
  assert.equal(emittedOf("a.ts", before), emittedOf("a.ts", "// said\nexport const a = (b: string | number): unknown =>\n  b;"));
  assert.notEqual(emittedOf("a.ts", before), emittedOf("a.ts", "export const a = (b: number) => -b;"));
});

test("HEY-439: a return added under an old condition has its guard dropped, and a table test's body is left", () => {
  const added = "function f(a) {\n  if (a) {\n    return;\n  }\n  g();\n}\n";
  const texts = Object.values(broken(added, "src/a.ts", [{ from: 3, to: 3, removed: "" }]));
  assert.ok(texts.some((text) => !text.includes("return")));
  assert.deepEqual(broken('test.each([1])("t", (a) => {\n  if (a) g();\n});\n', "src/a.test.ts"), {});
});

test("HEY-439: a type of a value is left, a test body written as a function too, and a compared condition is inverted once", () => {
  assert.deepEqual(Object.keys(broken("let a: 1 | true;")), []);
  assert.deepEqual(broken('test("t", function () { if (a) go(); });', "src/a.test.ts"), {});
  const inversions = faultsOf("src/a.ts", "if (a === b) go();", added("x")).filter((fault) => fault.words.startsWith("invert"));
  assert.equal(inversions.length, 1);
});
