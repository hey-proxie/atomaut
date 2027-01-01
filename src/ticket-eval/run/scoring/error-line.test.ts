import assert from "node:assert/strict";
import { test } from "node:test";
import { styleText } from "node:util";

import { errorLine } from "./error-line.ts";

const of = (message: unknown) => errorLine([{ message }, { message: "a later error" }]);

test("the first line of the first error is kept, without its colours", () => {
  assert.equal(of(`\n  ${styleText("red", "cgroup is read-only", { validateStream: false })}\nat a line below`), "cgroup is read-only");
  assert.equal(of("no room ".repeat(60))?.length, 300);
});

test("paths, secrets and addresses are taken out of the line", () => {
  assert.equal(of("ENOENT: no such file, open '/home/someone/.config/x.json'"), "ENOENT: no such file, open <path>");
  assert.equal(of(String.raw`cannot read <box>/tree/a.ts or C:\Users\someone`), "cannot read <path> or <path>");
  const [key, address] = [["AKIA", "ABCDEFGHIJKLMNOP"].join(""), ["someone", "corp.io"].join("@")];
  assert.equal(of(`refused ${key} for ${address}`), "refused <redacted: aws-access-key> for <redacted: email address>");
});

test("a path that names a need of the host leaves the need's name, so the line still says it", () => {
  assert.equal(of("mkdir '/sys/fs/cgroup/x.slice'"), "mkdir <cgroup path>");
  assert.equal(of("connect ENOENT /run/user/1/herdr/herdr.sock"), "connect ENOENT <herdr path>");
  assert.equal(of("open /var/lib/x/suite-slots/1"), "open <suite-slots path>");
});

test("a report with no error, or one with nothing to say, keeps none", () => {
  for (const errors of [undefined, [], [null], [{}], [{ message: "\n \n" }], "boom"]) assert.equal(errorLine(errors), undefined, JSON.stringify(errors));
});
