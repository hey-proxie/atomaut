// eslint-disable-line unicorn/name-replacements -- three test files in held folders import this path and may not be edited, so the file keeps its name
/**
 * library: this process's environment changed for one test case, and put back as it was
 */
import type { SavedVariable, TestBody } from "./environment-fixture.types.ts";

/** Run `body` with `variables` laid over this process's environment, and put each back as it was. */
export function withEnvironment(variables: Record<string, string>, body: TestBody): void {
  const before = Object.keys(variables).map((name) => ({ name, value: process.env[name] }));
  try {
    Object.assign(process.env, variables);
    body();
  } finally {
    for (const saved of before) restore(saved);
  }
}

/** Put the variable `name` back to `value`, which is undefined when it was not set. */
function restore({ name, value }: SavedVariable): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}
