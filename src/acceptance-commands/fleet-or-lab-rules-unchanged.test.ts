/**
 * a11ign/agent-org#832: THE RULES THAT SEND A ROW TO THE ORCHESTRATOR'S LANE ARE THE TEXT THEY WERE. `ROUTED_TO`, `FLEET_LAB_PATTERNS` and `fleetOrLabAcceptance`
 * decide which rows only the fleet's owner may claim, so a change to one of them is made on purpose, with its digest here.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { moduleSource } from "../lib/source-reading/source-text-reads.ts";
import { RESOURCES } from "../project/project-vocabulary.ts";
import { trackedTopLevelDirectories } from "../specs/region-paths.ts";

/** The fixture project declares no `vocabulary.resources`, so `FLEET_LAB_PATTERNS` is empty there and the digests below, taken from a declared vocabulary, cannot match. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture's vocabulary.resources is [], so FLEET_LAB_PATTERNS is empty and fleetOrLabAcceptance matches no command";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * The text of `ROUTED_TO`, `fleetOrLabAcceptance` and `FLEET_LAB_PATTERNS`' derivation, as source text and as the values the patterns hold.
 * @param workGate the work gate's source text
 * @param acceptance the acceptance commands' source text
 */
function untouchedRules(workGate: string, acceptance: string): Record<string, string> {
  const routed = /^export const ROUTED_TO = .*;$/m.exec(workGate)?.[0] ?? "";
  const start = acceptance.indexOf("export function fleetOrLabAcceptance(");
  const function_ = start === -1 ? "" : acceptance.slice(start, acceptance.indexOf("\n}\n", start) + 3);
  const binding = /^(?:export )?const \{ patterns: FLEET_LAB_PATTERNS.*$/m.exec(acceptance)?.[0] ?? "";
  const values = RESOURCES.map(({ pattern, reason, named }) => `${pattern.source}/${pattern.flags}\t${reason}\t${named}`).join("\n");
  return { ROUTED_TO: sha(routed), fleetOrLabAcceptance: sha(function_), "FLEET_LAB_PATTERNS binding": sha(binding), "FLEET_LAB_PATTERNS values": sha(values) };
}

const PINNED = {
  ROUTED_TO: "753541140a11e726955715640e10f9a0f987469424f4b5bd2b9ce5fbd60f5293",
  fleetOrLabAcceptance: "dde6be398445a21090a6bd2ac28e74f0beca8bb81aa62b89948d7fae5c6bf009",
  "FLEET_LAB_PATTERNS binding": "b948efc4ede89a2f8cf88d209aceeef1379f062b278d7a2e79143f85b7953904",
  "FLEET_LAB_PATTERNS values": "bc781e8411db5a05fd4fbbfa75affd684e56b4039081f28865859bd1be33c860",
};

test("ROUTED_TO, FLEET_LAB_PATTERNS and fleetOrLabAcceptance are byte-identical to origin/main; an edited fixture fails the check", { skip: SKIP_FIXTURE }, () => {
  const workGate = moduleSource("work-gate/vocabulary.ts");
  const acceptance = moduleSource("specs/acceptance-commands.ts");
  assert.deepEqual(untouchedRules(workGate, acceptance), PINNED);
  const edited = untouchedRules(workGate.replace('Object.freeze(["orchestrator"])', 'Object.freeze(["orchestrator", "worker-capture"])'), acceptance);
  assert.notEqual(edited.ROUTED_TO, PINNED.ROUTED_TO);
  assert.equal(edited.fleetOrLabAcceptance, PINNED.fleetOrLabAcceptance);
  const loosened = untouchedRules(workGate, acceptance.replace("const matched = section === null ? null : patternReason(section, patterns);", "const matched = null;"));
  assert.notEqual(loosened.fleetOrLabAcceptance, PINNED.fleetOrLabAcceptance);
  assert.equal(loosened.ROUTED_TO, PINNED.ROUTED_TO);
  const rebound = untouchedRules(workGate, acceptance.replace("resourcePatternsFrom(RESOURCES);", "resourcePatternsFrom([]);"));
  assert.notEqual(rebound["FLEET_LAB_PATTERNS binding"], PINNED["FLEET_LAB_PATTERNS binding"]);
});
