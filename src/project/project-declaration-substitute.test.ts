// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the declaration this run's host already holds, and one in memory
/** A test that runs a command in this process gives it its project through `substituteProjectDeclaration`; with none given, the project read from disk is answered. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { homeProjectDeclaration, substituteProjectDeclaration } from "./project-config.ts";

test("a substituted declaration is the one answered, and `null` puts the read one back", () => {
  const read = homeProjectDeclaration();
  const other = { ...read, code: [{ key: "", repo: "acme/other" }] };
  substituteProjectDeclaration(other);
  assert.equal(homeProjectDeclaration(), other);
  substituteProjectDeclaration(null);
  assert.equal(homeProjectDeclaration(), read);
});
