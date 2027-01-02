/**
 * HEY-675: starts are held back by an allowance or a login, or by the host's pressure.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { isStartsHeld } from "./starts-held.ts";

const pool = ([held, isPressed]: readonly [unknown, boolean]) => ({ held: () => held, holdsForPressure: () => isPressed }) as unknown as Parameters<typeof isStartsHeld>[0];

test("either hold alone holds starts back, and neither lets them go", () => {
  assert.deepEqual(([[null, false], [{ why: "allowance" }, false], [null, true], [undefined, false]] as const).map((state) => isStartsHeld(pool(state))), [false, true, true, false]);
});
