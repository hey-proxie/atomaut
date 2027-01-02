/**
 * HEY-678: the gate by content, on a real repository: the same lines at another place are another change.
 */
import { test } from "node:test";

import { assertRefused, run } from "./review-content-fixture.ts";

test("HEY-678: the same lines added at another place in an unchanged file are refused", () => {
  const twice = ["a() {", "  one();", "  two();", "  three();", "}", "b() {", "  one();", "  two();", "  three();", "}"];
  const it = run();
  it.git("checkout", "--quiet", "main");
  it.write("twin.ts", twice);
  it.commit("twins");
  it.publishMain();
  it.git("checkout", "--quiet", "-B", "work");
  it.write("twin.ts", twice.toSpliced(3, 0, "  exit();"));
  it.commit("feat: exit");
  it.review();
  it.write("twin.ts", twice.toSpliced(8, 0, "  exit();"));
  it.commit("fix: move it");
  assertRefused(it.bash("git push origin work"), /twin\.ts/);
});
