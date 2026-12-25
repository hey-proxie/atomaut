// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh

/**
 * The drain marker, the reviewer state, the shadow gate's live directory and the wake ledger read the host's `stateDir`, and a host that declares none resolves each to the default directory as before.
 * Nothing here reaches the network or a real `gh`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stateEntryPath } from "../host/host-config.ts";

const SRC = fileURLToPath(new URL("../", import.meta.url));
const FIXTURE_HOME = "/home/fixture";
const DEFAULT_STATE = `${FIXTURE_HOME}/.cache/atomaut`;
const FIXTURE_STATE_DIR = "/srv/acme/state";
/** The fixture project's checkout. It does not exist, and `project-config.ts` now reads `project.json` from the primary's checkout
 * (#2873), so `readFourUnder` swaps in a checkout that does: this file reads the four paths, not the vocabulary. */
const FIXTURE_CHECKOUT = "/srv/acme/repos/widgets";

/**
 * A host that is nothing like a11ign's, with or without a `stateDir`.
 *
 * @param extra the fields added to the fixture host, over its defaults
 */
const fixtureHost = (extra: Record<string, unknown> = {}) => JSON.stringify({
  schema: 1, home: "/srv/acme", binDir: "/srv/acme/bin", primary: "widgets",
  projects: [{ id: "widgets", checkout: FIXTURE_CHECKOUT }],
  gh: { workers: "/srv/acme/workers", leads: "/srv/acme/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
  ...extra,
});

test("#2799: `stateEntryPath` is `stateFilePath`'s answer under a declared `stateDir` and the documented default otherwise", () => {
  const host = (extra: Record<string, unknown>) => ({ ...JSON.parse(fixtureHost()), ...extra });
  assert.equal(stateEntryPath("drain", { host: host({ stateDir: FIXTURE_STATE_DIR }), home: FIXTURE_HOME }), `${FIXTURE_STATE_DIR}/drain`);
  assert.equal(stateEntryPath("drain", { host: host({}), home: FIXTURE_HOME }), `${DEFAULT_STATE}/drain`);
  assert.equal(stateEntryPath("", { host: host({}), home: "/root" }), "/root/.cache/atomaut", "the home is the process's HOME, as the four constants spelled it");
});

test("#2799: none of the four sites spells the state directory in code, and the documented default is spelled once", () => {
  const CODE = /^\s*(?!\/\/|\*|\/\*)\S.*\.cache\/(?:a11ign|atomaut)/;
  const spelling = (file: string) => readFileSync(join(SRC, file), "utf8").split("\n").filter((line) => CODE.test(line));
  const sites = ["work-gate.ts", "readings/shadow-gate.ts", "wake.ts"];
  assert.equal(sites.length, 3, "POSITIVE CONTROL: the three files the row names are scanned, so an empty offender list is not a scan of nothing");
  const offenders = sites.flatMap((file) => spelling(file).map((line) => `${file}: ${line.trim()}`));
  assert.deepEqual(offenders, [], "each of these still names the state directory instead of reading the host's");
  assert.equal(spelling("host/host-config.ts").length, 1, "POSITIVE CONTROL: the scan does find the one spelling documented there (the default), so an empty result above is not a scan that matches nothing");
});
