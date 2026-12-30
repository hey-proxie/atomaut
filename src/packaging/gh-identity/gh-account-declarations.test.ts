/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import "../host-units-project.ts";

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { homeHostConfig } from "../../host/host-config.ts";
import { unitsSpendingGh } from "../../host-units/host-drift-findings-and-notes/gh-spawn-reach.ts";
import { HUMAN_LOGIN_ON_HOST, humanLoginOnHost } from "../../host-units/host-drift-findings-and-notes/host-gh-login-reading.ts";
import { unitDrift, unitState } from "../../host-units/host-drift-findings-and-notes/systemd-unit-state.ts";
import { HUMAN_ACCOUNT_ALLOWED, identityDrift } from "../../host-units/host-drift-findings-and-notes/unit-identity-findings.ts";
import { SHIPPED_DIR, shippedUnits } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { hostUnitDrift } from "../../host-units/unit-drift/installed-unit-drift.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { identityStandIn } from "../host-units/git-config.test.support.ts";
import { hostWithOneUnit, shippedText, staleWithIdentity, UNIT_BODY } from "../host-units/host-units-fixture.ts";
import type { GhHostFiles } from "./gh-account-declarations.types.ts";

after(standInForFile(identityStandIn));

/**
 * A one-unit shipped directory and the deps `identityDrift` takes for it.
 *
 * @param body the text of the one shipped unit
 * @param extra fields merged over the deps, such as `humanAllowed`
 */
const oneUnit = (body: string, extra: Record<string, unknown> = {}) => ({
  shippedDir: "/shipped",
  readDir: (() => ["a11ign-x.service"]) as never,
  read: ((p: string) => (p.startsWith("/shipped") ? body : "execFileSync(\"gh\", [])")) as never,
  ...extra,
});

test("#2332: nothing shipped declares the person's account", () => {
  const declared = shippedUnits().filter((f) => f.endsWith(".service"))
    .map((f) => [f, /^Environment=GH_CONFIG_DIR=(.*)$/m.exec(shippedText(f))?.[1] ?? null]);
  assert.ok(declared.filter(([, directory]) => directory !== null).length >= 5, `too few units declare an account: ${JSON.stringify(declared)}`);
  assert.deepEqual(declared.filter(([, directory]) => directory !== null && /\.config\/gh/.test(String(directory))), [],
    "no shipped unit declares the person's config");
  assert.deepEqual(HUMAN_ACCOUNT_ALLOWED, {}, "and nothing is exempted: an entry needs `ceo`'s ruling");
});

const assertDeclaresHumanAccount = (directory: string) => {
  const [finding, ...rest] = identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\nEnvironment=GH_CONFIG_DIR=${directory}\n`));
  assert.deepEqual(rest, [], `${JSON.stringify(directory)}: one finding`);
  assert.equal(finding?.problem, "DECLARES THE HUMAN ACCOUNT", `${JSON.stringify(directory)} is the person`);
  assert.equal(finding?.unit, "a11ign-x.service");
  assert.match(finding.detail, /HUMAN_ACCOUNT_ALLOWED/, "and says how a ruled exception is recorded");
};

test("#2332 NEGATIVE CONTROL: a unit that declares the person's config IS a finding, however it spells the home", () => {
  for (const directory of ["/home/agent/.config/gh", "/home/agent/.config/gh/", "%h/.config/gh", "$HOME/.config/gh",
    "~/.config/gh", ""]) assertDeclaresHumanAccount(directory);
  for (const directory of ["/home/agent/workers/gh", "/home/agent/leads/gh"]) {
    assert.deepEqual(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\nEnvironment=GH_CONFIG_DIR=${directory}\n`)), [],
      `CONTROL: ${directory} is an org account`);
  }
  assert.deepEqual(identityDrift(oneUnit("[Service]\nExecStart=/usr/bin/true\nEnvironment=GH_CONFIG_DIR=/home/agent/.config/gh-bot\n")), []);
});

test("#2332: the LAST declaration wins, as in systemd, and a named allow-entry is honoured", () => {
  const human = "Environment=GH_CONFIG_DIR=/home/agent/.config/gh\n";
  const leads = "Environment=GH_CONFIG_DIR=/home/agent/leads/gh\n";
  assert.deepEqual(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${human}${leads}`)), [],
    "the person's line overridden by a later org one is the org account");
  assert.equal(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${leads}${human}`)).length, 1,
    "and the reverse order IS the person, whatever the first line said");
  assert.deepEqual(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${human}`,
    { humanAllowed: { "a11ign-x.service": "ceo ruled it, #0000" } })), [], "a named entry exempts exactly that unit");
  assert.equal(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${human}`,
    { humanAllowed: { "a11ign-y.service": "another unit's ruling" } })).length, 1, "and no other");
});

test("#2332 (review): systemd's OTHER `Environment=` spellings declare the person's account too, and are refused", () => {
  const human = "/home/agent/.config/gh";
  const assertHumanLine = (line: string) => {
    const [finding, ...rest] = identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${line}\n`));
    assert.deepEqual(rest, [], `${JSON.stringify(line)}: one finding`);
    assert.equal(finding?.problem, "DECLARES THE HUMAN ACCOUNT", `${JSON.stringify(line)} is the person`);
    assert.match(finding.detail, new RegExp(`GH_CONFIG_DIR=${human.replaceAll("/", String.raw`\/`)}`), "and names the value it read");
  };
  for (const line of [`Environment="GH_CONFIG_DIR=${human}"`, `Environment=PATH=/usr/bin GH_CONFIG_DIR=${human}`,
    `Environment=GH_CONFIG_DIR="${human}"`, `Environment='GH_CONFIG_DIR=${human}'`,
    `Environment="PATH=/a b" "GH_CONFIG_DIR=${human}" X=1`, `Environment=PATH=/usr/bin \\\n  GH_CONFIG_DIR=${human}`,
    `Environment = GH_CONFIG_DIR=${human}`, `   Environment=GH_CONFIG_DIR=${human}`]) assertHumanLine(line);
});

test("#2332 (review): those spellings are also DECLARATIONS -- a gh-reaching unit using one is not 'undeclared'", () => {
  const assertOrgDeclaration = (line: string) => {
    assert.deepEqual(identityDrift(oneUnit(`[Service]\nExecStart=/home/agent/.local/bin/opaque.sh\n${line}\n`)), [],
      `${line}: an org account, declared`);
    const [unit] = unitsSpendingGh(oneUnit(`[Service]\nExecStart=/home/agent/.local/bin/opaque.sh\n${line}\n`));
    assert.equal(unit?.declared, true, `${line} counts as a declaration`);
  };
  for (const line of ['Environment="GH_CONFIG_DIR=/home/agent/leads/gh"', "Environment=PATH=/usr/bin GH_CONFIG_DIR=/home/agent/workers/gh"]) assertOrgDeclaration(line);
  for (const line of ["Environment=NOT_GH_CONFIG_DIR=/home/agent/.config/gh", "# Environment=GH_CONFIG_DIR=/home/agent/.config/gh",
    "Environment=PATH=/home/agent/.config/gh", 'Environment="X=GH_CONFIG_DIR=/home/agent/.config/gh"',
    "Environment=GH_CONFIG_DIR=/home/agent/.config/gh\nEnvironment="]) {
    assert.deepEqual(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${line}\n`))
      .filter((f) => f.problem === "DECLARES THE HUMAN ACCOUNT"), [], `${JSON.stringify(line)} declares no human account`);
  }
  const [none] = unitsSpendingGh(oneUnit("[Service]\nExecStart=/home/agent/.local/bin/opaque.sh\nEnvironment=GH_CONFIG_DIR=/home/agent/.config/gh\nEnvironment=\n"));
  assert.equal(none?.declared, false, "an empty `Environment=` resets the list, so the earlier line is no declaration");
});

test("#2332: `host:check` REFUSES an undeclared gh unit and a human-declaring one -- the check is wired in", () => {
  const clean = hostWithOneUnit("");
  assert.deepEqual(hostUnitDrift(clean).filter((d) => /IDENTITY|HUMAN/.test(d.problem)), [],
    "CONTROL: the declaring fixture unit reads clean, so what follows is the unit's doing");
  const unit = "a11ign-board-report.service";
  const body = (line: string) => UNIT_BODY(join(clean.shippedDir, "..", "repo")).replace(
    "Environment=GH_CONFIG_DIR=/home/agent/workers/gh\n", () => line);
  const writeUnitCopies = (line: string) => {
    writeFileSync(join(clean.shippedDir, unit), body(line));
    writeFileSync(join(clean.installedDir, unit), body(line));
  };
  for (const [line, problem] of [["", "NO IDENTITY DECLARED"],
    ["Environment=GH_CONFIG_DIR=/home/agent/.config/gh\n", "DECLARES THE HUMAN ACCOUNT"]] as const) {
    writeUnitCopies(line);
    assert.ok(hostUnitDrift(clean).some((d) => d.problem === problem && d.unit === unit),
      `${problem}: \`host:check\` reports it against the unit`);
  }
});

test("#3643: a shipped unit that declares no GH_CONFIG_DIR is a finding EVEN WHERE NO `gh` SPAWN IS REACHABLE", () => {
  const silent = oneUnit("[Service]\nType=oneshot\n");
  assert.deepEqual(unitsSpendingGh(silent), [], "the unit reaches no gh spawn and starts no command at all");
  const [finding, ...rest] = identityDrift(silent);
  assert.deepEqual(rest, [], "one finding");
  assert.equal(finding?.problem, "NO IDENTITY DECLARED");
  assert.equal(finding?.unit, "a11ign-x.service");
  assert.match(finding.detail, /reaches no `gh` spawn/, "and says why it is a finding anyway");
  assert.match(finding.detail, /\/home\/agent\/workers\/gh/, "the remedy names the workers dir");
  assert.match(finding.detail, /\/home\/agent\/leads\/gh/, "and the leads dir");
  assert.match(finding.detail, /pnpm run host:install/, "and the command that lands the unit");
  assert.deepEqual(identityDrift(oneUnit("[Service]\nType=oneshot\nEnvironment=GH_CONFIG_DIR=/home/agent/workers/gh\n")), []);
  const spawning = identityDrift(oneUnit("[Service]\nExecStart=/home/agent/.local/bin/opaque.sh\n"));
  assert.equal(spawning.length, 1);
  assert.match(spawning[0].detail, /UNKNOWN rather than no/);
});

const writeHostsYml = (directory: string, text: string) => {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "hosts.yml"), text);
};

/**
 * A host whose `~/.config/gh` and two bot configs hold exactly the `hosts.yml` texts given.
 *
 * @param files the `hosts.yml` text for each config, where `null` writes nothing
 * @param files.person the text of the person's own config
 * @param files.workers the text of the workers' bot config
 * @param files.leads the text of the leads' bot config
 */
const ghHost = (files: Partial<GhHostFiles>) => {
  const root = temporaryDirectory("host-units-3643-");
  const directories = { person: join(root, "home", ".config", "gh"), workers: join(root, "workers", "gh"), leads: join(root, "leads", "gh") };
  const texts = { workers: "user: workers-bot\n", leads: "user: leads-bot\n", ...files };
  for (const [name, text] of Object.entries(texts)) {
    if (text === null) continue;
    writeHostsYml(directories[name as keyof typeof directories], text);
  }
  return { host: { ...homeHostConfig(), home: join(root, "home"), gh: { ...homeHostConfig().gh, workers: join(root, "workers"), leads: join(root, "leads") } } as never, dirs: directories };
};

const hostsYml = (user: string) => `github.com:\n    users:\n        ${user}:\n            oauth_token: gho_x\n    git_protocol: https\n    user: ${user}\n`;

const assertHumanLoginFinding = (user: string) => {
  const { host, dirs } = ghHost({ person: hostsYml(user), workers: hostsYml("a11ign-ai-workers"), leads: hostsYml("a11ign-ai-leads") });
  const [finding, ...rest] = humanLoginOnHost({ host });
  assert.deepEqual(rest, [], `${user}: one finding`);
  assert.equal(finding?.problem, HUMAN_LOGIN_ON_HOST);
  assert.equal(finding?.unit, dirs.person);
  assert.equal(finding?.manualFix, true, "`host:install` writes no line of it");
  assert.match(finding.detail, new RegExp(`\`${user}\``), "and names the login it read");
  assert.match(finding.detail, /\/workers\/gh/);
  assert.match(finding.detail, /\/leads\/gh/);
};

test("#3643: a human login in ~/.config/gh is a finding, however the person is named", () => {
  for (const user of ["DanBeckDev", "somebody-renamed"]) assertHumanLoginFinding(user);
  assert.equal(humanLoginOnHost(ghHost({ person: "github.com:\n    user: DanBeckDev\n    oauth_token: x\n" })).length, 1);
  const mixed = ghHost({ person: "github.com:\n    users:\n        workers-bot:\n            oauth_token: x\n        DanBeckDev:\n            oauth_token: y\n    user: workers-bot\n" });
  const [mixedFinding] = humanLoginOnHost(mixed);
  assert.match(mixedFinding.detail, /`DanBeckDev`/);
  assert.doesNotMatch(mixedFinding.detail, /workers-bot|oauth_token/);
});

test("#3643 CONTROLS: a bot login passes, a missing ~/.config/gh passes, an empty one passes", () => {
  const workersBot = hostsYml("workers-bot");
  assert.deepEqual(humanLoginOnHost(ghHost({ person: workersBot })), [], "the workers account");
  const leadsBot = hostsYml("leads-bot");
  assert.deepEqual(humanLoginOnHost(ghHost({ person: leadsBot })), [], "the leads account");
  assert.deepEqual(humanLoginOnHost(ghHost({ person: null })), [], "no ~/.config/gh is a pass, not an unknown");
  assert.deepEqual(humanLoginOnHost(ghHost({ person: "" })), [], "a hosts.yml with no login in it");
  assert.deepEqual(humanLoginOnHost(ghHost({ person: "github.com:\n    users: {}\n" })), []);
});

test("#3643: an UNREADABLE ~/.config/gh is a finding that says it does not know, and an unreadable bot config says the bot logins are incomplete", () => {
  const { host, dirs } = ghHost({ person: null });
  mkdirSync(join(dirs.person, "hosts.yml"), { recursive: true });
  const [finding, ...rest] = humanLoginOnHost({ host });
  assert.deepEqual(rest, []);
  assert.equal(finding?.problem, "HOST GH LOGIN UNREADABLE");
  assert.match(finding.detail, /UNKNOWN rather than no/, "it is never read as clean");
  const noBots = ghHost({ person: hostsYml("DanBeckDev"), workers: null });
  const [noBotsFinding] = humanLoginOnHost(noBots);
  assert.equal(noBotsFinding?.problem, HUMAN_LOGIN_ON_HOST);
  assert.match(noBotsFinding.detail, /could not be read, so the bot logins are incomplete/);
});

test("#3643: `host:check` REFUSES a human login on the host -- the check is wired in", () => {
  const clean = hostWithOneUnit("");
  assert.deepEqual(hostUnitDrift(clean).filter((d) => d.problem === HUMAN_LOGIN_ON_HOST), [], "CONTROL: the pinned fixture reads clean");
  const { host } = ghHost({ person: hostsYml("DanBeckDev") });
  assert.ok(hostUnitDrift({ ...clean, host, readGhHosts: undefined }).some((d) => d.problem === HUMAN_LOGIN_ON_HOST),
    "`host:check` reports it");
});

test("#2332: a shipped unit that changes the account is a reviewed change, NOT 'installed identity the repo lacks'", () => {
  const state = unitState("a11ign-corpus-release-nightly.service", {
    exists: (() => true) as never,
    read: ((p: string) => (p.startsWith(SHIPPED_DIR)
      ? "[Service]\nEnvironment=GH_CONFIG_DIR=/home/agent/leads/gh\n"
      : "[Service]\nEnvironment=GH_CONFIG_DIR=/home/agent/.config/gh\n")) as never,
  });
  assert.deepEqual(state.identityRevert, []);
  assert.equal(unitDrift([state])[0].problem, "STALE");
  assert.deepEqual(staleWithIdentity().identityRevert, ["Environment=GH_CONFIG_DIR=/home/agent/workers/gh"]);
});
