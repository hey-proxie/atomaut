// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import "../host-units-project.ts";
import { trustingEvery, hostWithOneUnit, matchedCodex } from "./host-units-fixture.ts";
import { codexTrustDrift, codexTrustedProjects } from "../../host-units/host-drift-findings-and-notes.ts";
import { hostUnitDrift } from "../../host-units.ts";
import { homeHostConfig } from "../../host/host-config.ts";
import type { CodexConfigReader } from "./clone-trust-and-cli-daemon.types.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { hostProbes } from "../../lib/stand-ins/host-probes.test.support.ts";

after(standInForFile(hostProbes));

const cloneHost = (clones: Record<string, string> | undefined) => ({ ...homeHostConfig(), home: "/h", ...(clones === undefined ? {} : { clones }) } as never);
const CLONES = { "agent-org": "/r/agent-org", toolchain: "/r/toolchain" };

const readCodexConfig = () => trustingEvery(["/r/agent-org", "/r/other"]);
const refuse = (code: string) => () => { throw Object.assign(new Error("boom"), { code }); };
const skewed = (cliVersion: string) => (program: string, arguments_: string[]) => arguments_[0] === "features" ? matchedCodex(program, arguments_)
  : JSON.stringify({ status: "running", cliVersion, appServerVersion: "0.162.0", managedCodexPath: "/daemon/codex" });

test("#3702: a declared clone with no trusted table is a finding naming the clone, and the remedy edits nothing", () => {
  const host = cloneHost(CLONES);
  const [finding, ...rest] = codexTrustDrift({ host, readCodexConfig });
  assert.deepEqual(rest, [], "only the clone without an entry");
  assert.equal(finding?.unit, "/r/toolchain");
  assert.equal(finding.problem, "CLONE NOT TRUSTED BY CODEX");
  assert.equal(finding.manualFix, true, "the grant is a ruling, so `host:install` is not offered as the fix");
  assert.match(finding.detail, /\[projects\."\/r\/toolchain"\]/, "it names the exact table to add");
  assert.match(finding.detail, /edits nothing/);
  assert.deepEqual(codexTrustDrift({ host, readCodexConfig: () => trustingEvery(["/r/agent-org", "/r/toolchain"]) }), []);
});

test("#3702: `trust_level` counts only inside the clone's own table, and only when it is \"trusted\"", () => {
  const host = cloneHost({ toolchain: "/r/toolchain" });
  const drift = (text: string) => codexTrustDrift({ host, readCodexConfig: () => text }).length;
  assert.equal(drift('[projects."/r/toolchain"]\ntrust_level = "untrusted"\n'), 1, "a table that says untrusted is not trust");
  assert.equal(drift('[projects."/r/toolchain"]\nother = 1\n[projects."/r/else"]\ntrust_level = "trusted"\n'), 1, "a neighbour's line is not this clone's");
  assert.equal(drift('[projects."/r/toolchain/sub"]\ntrust_level = "trusted"\n'), 1, "a child path is not the clone: nothing wider");
  assert.equal(drift('trust_level = "trusted"\n[projects."/r/toolchain"]\n'), 1, "a line above the table is not inside it");
  assert.equal(drift("[projects.'/r/toolchain']  # added by hand\ntrust_level = 'trusted' # ruled\n"), 0, "single quotes and trailing comments are TOML too");
  assert.deepEqual([...codexTrustedProjects(trustingEvery(["/a", "/b"]))], ["/a", "/b"]);
});

test("#3702: an absent or unreadable config says which, and no `clones` means nothing to check", () => {
  const host = cloneHost({ toolchain: "/r/toolchain" });
  const [absent] = codexTrustDrift({ host, readCodexConfig: refuse("ENOENT") });
  assert.match(absent?.detail ?? "", /it does not exist/, "absent is a finding, not 'trusts everything'");
  const [unreadable] = codexTrustDrift({ host, readCodexConfig: refuse("EACCES") });
  assert.match(unreadable?.detail ?? "", /could not be read \(boom\)/, "unreadable is a finding that says it does not know");
  assert.deepEqual(codexTrustDrift({ host: cloneHost(undefined), readCodexConfig: refuse("ENOENT") }), [], "no clones declared: nothing to trust");
});

test("#3702: `host:check` REPORTS an untrusted clone -- the check is wired in", () => {
  const clean = hostWithOneUnit("");
  const host = { ...homeHostConfig(), clones: CLONES } as never;
  const flagged = (readCodexConfig: CodexConfigReader) => hostUnitDrift({ ...clean, host, readCodexConfig }).filter((d) => d.problem === "CLONE NOT TRUSTED BY CODEX");
  assert.deepEqual(flagged(() => trustingEvery(Object.values(CLONES))), [], "CONTROL: every declared clone trusted reads clean");
  assert.deepEqual(flagged(() => "").map((d) => d.unit).toSorted(compareCodeUnits), Object.values(CLONES).toSorted(compareCodeUnits), "a config trusting nothing flags every declared clone");
});

test("#4437: `host:check` REPORTS a CLI and a daemon that disagree -- the check is wired in", () => {
  const clean = hostWithOneUnit("");
  const flagged = (cliVersion: string) => hostUnitDrift({ ...clean, codexDrift: { run: skewed(cliVersion) } })
    .filter((d) => d.problem === "CODEX CLIENT AND DAEMON DISAGREE");
  assert.deepEqual(flagged("0.162.0"), [], "CONTROL: the pinned fixture, one build, reads clean");
  assert.equal(flagged("0.157.0").length, 1, "a CLI five releases behind its daemon is one finding");
  assert.match(flagged("0.157.0")[0].detail, /the CLI is 0\.157\.0 and the daemon it talks to is 0\.162\.0/);
});
