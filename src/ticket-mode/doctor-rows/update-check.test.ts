/** HEY-653: the update check's throwaway services */
import assert from "node:assert/strict";
import { test } from "node:test";

import { layoutOf, servicesEnvironment } from "../../../scripts/board-update-check/board-update-check-run.ts";

test("HEY-653: the update check's board runs no doctor, and writes no doctor row", () => {
  assert.equal(servicesEnvironment(layoutOf("/no-such-run")).ATOMAUT_DOCTOR_ROWS, "off");
});
