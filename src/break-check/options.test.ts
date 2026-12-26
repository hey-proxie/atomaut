/** HEY-439: what break-check is asked, and what it refuses */
import assert from "node:assert/strict";
import { test } from "node:test";
import { optionsOf } from "./options.ts";

test("HEY-439: a memory limit that is no size above 0 is refused", () => {
  for (const memory of ["0", "much"]) assert.equal(optionsOf(["--memory", memory]), "--memory must be a size, such as 4G or 512M");
});
