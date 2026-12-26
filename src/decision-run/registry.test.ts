// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- imports fixture modules written into a private temp directory; nothing here spawns a process or reaches a tracker.
/**
 * agent-org#902: A CLASS IS A FILE, AND `loadClasses` REFUSES, BY FILE NAME, WHAT IS NOT ONE.
 *
 * POSITIVE CONTROL: two well-formed class files load, by cause, and a test file and a non-`.ts` file beside them are not imported.
 * NEGATIVE CONTROL: a module whose default export is not a class, a module with none, a file that does not import and two classes for one cause are
 * each refused with the file's name; an absent directory is no classes and is not an error.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadClasses, whyNotClass, DecisionClassError } from "./registry.ts";

const compareCodeUnits = (a: string, b: string): number => Number(a > b) - Number(a < b);

/**
 * A class module's source: plain JS, which a `.ts` file may be.
 *
 * @param cause the cause the class answers, written as its `cause` field
 * @param over the fields that replace the valid defaults, by name, each as source text
 */
const classSource = (cause: string, over: Record<string, string> = {}): string => {
  const fields: Record<string, string> = {
    cause: JSON.stringify(cause),
    schema: "{ type: \"object\", required: [\"answer\"], properties: { answer: { type: \"string\" } } }",
    allowed: "[\"merge\", \"hold\"]",
    buildQuestion: "() => ({ text: \"q\", default: \"hold\", allowed: [\"merge\", \"hold\"] })",
    actionsFor: "() => []",
    ...over,
  };
  return `export default { ${Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join(", ")} };\n`;
};

/** Every fixture directory is a child of this one, removed once the file's tests are done (the private TMPDIR is checked empty at the end of a run). */
const ROOT = mkdtempSync(join(tmpdir(), "registry-902-"));
after(() => rmSync(ROOT, { recursive: true, force: true }));

async function assertFieldRefused(field: string, over: Record<string, string>): Promise<void> {
  const error = await refusal(fixture({ "c.ts": classSource("c", over) }));
  assert.equal(error.file, "c.ts", field);
  assert.ok(error.message.includes(`\`${field}\``), `${field}: ${error.message}`);
  assert.ok(!error.message.includes("SECRET-VALUE"), error.message);
}

function fixture(files: Record<string, string>): string {
  const directory = mkdtempSync(join(ROOT, "case-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
  return directory;
}

const refusal = async (directory: string): Promise<DecisionClassError> => {
  try {
    assert.fail(`loadClasses did not refuse: ${String(await loadClasses(directory))}`);
  } catch (error: unknown) {
    assert.ok(error instanceof DecisionClassError, String(error));
    return error;
  }
};

test("POSITIVE CONTROL: every non-test .ts file is a class and the map is keyed by cause", async () => {
  const directory = fixture({
    "answer-owed.ts": classSource("answer-owed"),
    "review-requested.ts": classSource("review-requested", { tierQuestion: "() => ({ text: \"t\", default: \"sonnet\", allowed: [\"sonnet\", \"opus\"] })" }),
    "answer-owed.test.ts": "throw new Error(\"a test file was imported\");\n",
    "notes.md": "not a module\n",
  });
  const classes = await loadClasses(directory);
  assert.deepEqual(classes.keys().toArray().toSorted(compareCodeUnits), ["answer-owed", "review-requested"]);
  assert.equal(classes.get("answer-owed")?.cause, "answer-owed");
  assert.equal(typeof classes.get("review-requested")?.tierQuestion, "function");
  assert.equal(classes.get("answer-owed")?.tierQuestion, undefined);
});

test("POSITIVE CONTROL: a class that only the directory makes known is the whole of adding one", async () => {
  const empty = fixture({});
  const none = await loadClasses(empty);
  assert.equal(none.size, 0);
  const one = fixture({ "x.ts": classSource("x") });
  const loaded = await loadClasses(one);
  assert.deepEqual(loaded.keys().toArray(), ["x"]);
});

test("NEGATIVE CONTROL: an absent directory is no classes, not an error", async () => {
  const directory = join(ROOT, "classes-never-made");
  const loaded = await loadClasses(directory);
  assert.equal(loaded.size, 0);
});

test("NEGATIVE CONTROL: a default export that is not a class is refused by file name, and the good file beside it is not enough", async () => {
  const directory = fixture({ "good.ts": classSource("good"), "bad.ts": "export default { cause: \"bad\" };\n" });
  const error = await refusal(directory);
  assert.equal(error.file, "bad.ts");
  assert.ok(error.message.includes("bad.ts"));
});

test("NEGATIVE CONTROL: a module with no default export, and one exporting a string, are refused by file name", async () => {
  const none = await refusal(fixture({ "named-only.ts": "export const cls = 1;\n" }));
  assert.equal(none.file, "named-only.ts");
  const string_ = await refusal(fixture({ "string.ts": "export default \"answer-owed\";\n" }));
  assert.equal(string_.file, "string.ts");
});

test("NEGATIVE CONTROL: each missing or mistyped field is its own refusal, and none repeats the content", async () => {
  const cases: [string, Record<string, string>][] = [
    ["cause", { cause: "7" }],
    ["schema", { schema: "\"not-an-object\"" }],
    ["allowed", { allowed: "[]" }],
    ["allowed", { allowed: "[1]" }],
    ["buildQuestion", { buildQuestion: "\"SECRET-VALUE\"" }],
    ["tierQuestion", { tierQuestion: "\"SECRET-VALUE\"" }],
    ["actionsFor", { actionsFor: "null" }],
  ];
  for (const [field, over] of cases) await assertFieldRefused(field, over);
});

test("NEGATIVE CONTROL: a file that does not import is refused by file name", async () => {
  const error = await refusal(fixture({ "broken.ts": "export default {{{\n" }));
  assert.equal(error.file, "broken.ts");
});

test("NEGATIVE CONTROL: two classes for one cause are refused, naming the second file and the first", async () => {
  const error = await refusal(fixture({ "a-first.ts": classSource("same"), "b-second.ts": classSource("same") }));
  assert.equal(error.file, "b-second.ts");
  assert.ok(error.message.includes("b-second.ts") && error.message.includes("a-first.ts"), error.message);
});

test("whyNotClass: null for a class, a reason for everything else", () => {
  const ok = { cause: "c", schema: {}, allowed: ["a"], buildQuestion: () => null, actionsFor: () => [] };
  assert.equal(whyNotClass(ok), null);
  for (const value of [null, undefined, 3, [], { ...ok, cause: "" }]) assert.notEqual(whyNotClass(value), null, JSON.stringify(value));
});
