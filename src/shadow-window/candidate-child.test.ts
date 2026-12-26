import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { decide } from "../work-gate-program.ts";
import { decisionModuleOf } from "./candidate-child.ts";

const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url));

test("the gate the shipped unit names is read through the module that decides, since importing the command would run the gate", () => {
  const unit = readFileSync(fromHere("../../host/shadow-window.service.in"), "utf8");
  assert.match(unit, /--candidate=\S+\/src\/work-gate\.ts /, "CONTROL: the unit still names the command");
  assert.equal(decisionModuleOf(fromHere("../work-gate.ts")), fromHere("../work-gate-program.ts"));
  assert.equal(typeof decide, "function");
});

test("a candidate that is itself the module is imported as it is named", () => {
  assert.equal(decisionModuleOf(fromHere("./gap-reading.ts")), fromHere("./gap-reading.ts"));
});
