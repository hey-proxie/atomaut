// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { readdirSync } from "node:fs";
import { basename } from "node:path";
import "../host-units-project.ts";
import { WITHOUT_MESSAGING, shippedText } from "../host-units/host-units-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { shippedUnits, SHIPPED_DIR, PROJECT_UNITS_DIR, OPTIONAL_UNITS, HOST_OPTIONAL_UNITS } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { compileCacheNotes, compileCacheDrift, declaredCompileCache } from "../../host-units/host-drift-findings-and-notes.ts";
import { driftReport } from "../../host-units.ts";

/**
 * A shipped-directory stub whose `read` answers from the table, so no real unit file is involved.
 *
 * @param units the text of each unit, keyed by its file name
 */
const stubUnits = (units: Record<string, string>) => ({
  shippedDir: "/stub",
  readDir: (() => Object.keys(units)) as never,
  read: ((p: string) => units[basename(p)]) as never,
});

test("#2458: every shipped service puts the compile cache under a home's .cache", () => {
  const listed = [...readdirSync(SHIPPED_DIR).filter((f) => f.endsWith(".service.in") && !Object.hasOwn(OPTIONAL_UNITS, f) && !Object.hasOwn(HOST_OPTIONAL_UNITS, f)).map((f) => `a11ign-${f.slice(0, -".in".length)}`),
    ...readdirSync(PROJECT_UNITS_DIR).filter((f) => f.endsWith(".service"))].toSorted(compareCodeUnits);
  const services = listed;
  assert.deepEqual(services, shippedUnits({ directory: SHIPPED_DIR, declaredKeys: WITHOUT_MESSAGING }).filter((unit) => unit.endsWith(".service")));
  assert.notDeepEqual(services, [], "nothing ships, so the emptiness below would prove nothing");
  assert.deepEqual(compileCacheDrift({ declaredKeys: WITHOUT_MESSAGING }), []);
  for (const service of services) {
    assert.equal(declaredCompileCache(shippedText(service)),
      "%h/.cache/node-compile-cache", `${service} declares a different directory from the others`);
  }
});

test("#2458 NEGATIVE CONTROL: a unit that says nothing, or names /tmp, or resets the line, IS a finding", () => {
  const line = "Environment=NODE_COMPILE_CACHE=%h/.cache/node-compile-cache";
  const findings = compileCacheDrift(stubUnits({
    "a11ign-silent.service": "[Service]\nExecStart=/usr/bin/npm run x\n",
    "a11ign-tmp.service": "[Service]\nEnvironment=NODE_COMPILE_CACHE=/tmp/node-compile-cache\n",
    "a11ign-commented.service": `[Service]\n# ${line}\n`,
    "a11ign-reset.service": `[Service]\n${line}\nEnvironment=\n`,
    "a11ign-elsewhere.service": "[Service]\nEnvironment=NODE_COMPILE_CACHE=/var/cache/node\n",
    "a11ign-percent-h.service": `[Service]\n${line}\n`,
    "a11ign-absolute.service": "[Service]\nEnvironment=NODE_COMPILE_CACHE=/home/agent/.cache/node-compile-cache\n",
    "a11ign-quoted.service": `[Service]\nEnvironment=PATH=/bin "NODE_COMPILE_CACHE=%h/.cache/node-compile-cache"\n`,
    "a11ign-timer-only.timer": "[Timer]\nOnCalendar=daily\n",
  }));
  assert.deepEqual(findings.map((f) => f.unit).toSorted(compareCodeUnits), [
    "a11ign-commented.service", "a11ign-elsewhere.service", "a11ign-reset.service",
    "a11ign-silent.service", "a11ign-tmp.service"]);
  assert.match(findings.find((f) => f.unit === "a11ign-silent.service")?.detail ?? "", /declares no/);
  assert.match(findings.find((f) => f.unit === "a11ign-tmp.service")?.detail ?? "", /\/tmp\/node-compile-cache/);
});

test("#2458: the last declaration wins, as in systemd, and a cache in a different variable is not one", () => {
  assert.equal(declaredCompileCache("Environment=NODE_COMPILE_CACHE=/a\nEnvironment=NODE_COMPILE_CACHE=/b\n"), "/b");
  assert.equal(declaredCompileCache("Environment=GH_CONFIG_DIR=/x\n"), null);
});

const ZSHENV_HOME = "/home/agent";
const zshenvNotes = (zshenv: string | null) => compileCacheNotes({ home: ZSHENV_HOME, zshenvPath: `${ZSHENV_HOME}/.zshenv`,
  read: ((path: string) => {
    if (zshenv === null) throw new Error(`ENOENT: ${path}`);
    return zshenv;
  }) as never });

testEach("#2552: a .zshenv that does not export NODE_COMPILE_CACHE under $HOME/.cache is ONE note, never a failure", [
  { name: "no such line", zshenv: "export PATH=/usr/local/bin:$PATH\n", count: 1 },
  { name: "pointing at /tmp", zshenv: "export NODE_COMPILE_CACHE=/tmp/node-compile-cache\n", count: 1 },
  { name: "a comment is not an export", zshenv: "# export NODE_COMPILE_CACHE=\"$HOME/.cache/x\"\n", count: 1 },
  { name: "a missing file is the regression itself", zshenv: null, count: 1 },
  { name: "CONTROL: the recommended spelling reads clean", zshenv: 'export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-$HOME/.cache/node-compile-cache}"\n\nexport X=1\n', count: 0 },
  { name: "braced HOME", zshenv: "export NODE_COMPILE_CACHE=${NODE_COMPILE_CACHE:-${HOME}/.cache/nc}\n", count: 0 },
  { name: "the literal home", zshenv: "export NODE_COMPILE_CACHE=${NODE_COMPILE_CACHE:-/home/agent/.cache/nc}\n", count: 0 },
  { name: "HEY-320: the recommended line with a comment after it", zshenv: 'export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-$HOME/.cache/node-compile-cache}" # HEY-320\n', count: 0 },
  { name: "HEY-320: a plain export replaces a run's own cache", zshenv: 'export NODE_COMPILE_CACHE="$HOME/.cache/node-compile-cache"\n', count: 1 },
  { name: "HEY-320: a default outside the home's .cache", zshenv: "export NODE_COMPILE_CACHE=${NODE_COMPILE_CACHE:-/tmp/nc}\n", count: 1 },
  { name: "the LAST export is the one in force", zshenv: 'export NODE_COMPILE_CACHE="$HOME/.cache/nc"\nexport NODE_COMPILE_CACHE=/tmp/x\n', count: 1 },
], (c) => assert.equal(zshenvNotes(c.zshenv).length, c.count, c.name));

test("HEY-320: a plain export under $HOME/.cache has a note of its own, which gives the line that keeps a run's cache", () => {
  const [note] = zshenvNotes('export NODE_COMPILE_CACHE="$HOME/.cache/node-compile-cache"\n');
  assert.equal(note.problem, "INTERACTIVE SHELLS REPLACE A RUN'S OWN COMPILE CACHE");
  assert.ok(note.detail.includes('export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-$HOME/.cache/node-compile-cache}"'), note.detail);
});

test("#2552: the one note for a missing export names its file and problem, and never turns a clean host into problems", () => {
  const [note] = zshenvNotes(null);
  assert.equal(note.problem, "INTERACTIVE SHELLS GET NO COMPILE CACHE UNDER THE HOME");
  assert.equal(note.unit, `${ZSHENV_HOME}/.zshenv`);
  const report = driftReport([], [note]);
  assert.match(report, /^host units: every shipped unit is installed/, "a note never turns a clean host into problems");
  assert.doesNotMatch(report, /problem\(s\)/);
  assert.equal(compileCacheNotes({ home: "", read: (() => "export NODE_COMPILE_CACHE=/.cache/x\n") as never }).length, 1,
    "an unset HOME cannot make `/.cache` count as under the home");
});
