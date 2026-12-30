/** HEY-592: `atomaut update` takes the read door as one of its steps. Apart from `install-door.test.ts`, because the list of steps needs git history, which the acceptance job does not have. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { upkeepSteps } from "../../../host-units/unit-install/unit-install-passes.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { defaultPlace } from "../../place.ts";
import { FLOOR_FILE } from "../log-reads/floor.ts";

/** A store with a tunnel in a folder of its own. */
function storeWithTunnel() {
  const place = defaultPlace(temporaryDirectory("door-step-"));
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  writeFileSync(join(place.unitDir, "monitoring-tunnel.service"), "[Unit]\n");
  writeFileSync(join(place.dir, "tunnel.sh"), "#!/bin/sh\n");
  return place;
}

test("the update's step brings the door to the store it is given", () => {
  const place = storeWithTunnel();
  const seams = { run: () => {}, say: () => {}, settle: () => {} };
  const step = upkeepSteps({ monitoring: { place, seams } }).find(({ name }) => name === "the read door");
  step?.run();
  assert.ok(existsSync(join(place.dir, FLOOR_FILE)));
});

test("an update takes the door as a step of its own, right after the collector's rules", () => {
  const names = upkeepSteps().map(({ name }) => name);
  assert.equal(names[names.indexOf("the monitoring rules") + 1], "the read door");
});
