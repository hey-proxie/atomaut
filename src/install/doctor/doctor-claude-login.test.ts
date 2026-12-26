// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the doctor's reads of this machine are injected: `claude` is never run, and no file of the machine is read
/** HEY-120: the doctor's `claude login` row judges `claude auth status --json` as the board does, and its `claude token` row warns when an unattended host has no token that outlives an interactive login, without ever putting the token in the row. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { claudeLoginCheck, claudeRows, claudeTokenCheck, LOGIN_EXPIRING_WITHIN_MS } from "./doctor-claude-login.ts";
import type { Check } from "./rows/check-row.types.ts";
import type { DoctorDependencies } from "./doctor-dependencies.types.ts";
import type { TokenFile } from "./doctor-claude-login.types.ts";

const NOW = Date.UTC(2026, 11, 15, 19, 0, 0);
const DAY = 86_400_000;
const SECRET = "sk-ant-oat01-THE-SECRET-TOKEN";
const status = (over: object): DoctorDependencies["exec"] => (file, arguments_) => {
  assert.deepEqual([file, ...arguments_], ["claude", "auth", "status", "--json"], "the row asks the CLI's own status and nothing else");
  return { status: 0, stdout: JSON.stringify({ email: "someone@example.com", orgName: "Secret Org", ...over }), stderr: "" };
};
const login = (exec: DoctorDependencies["exec"]) => claudeLoginCheck({ exec, now: () => NOW });

test("HEY-120: a login that works is a pass that says how it is held and when it expires", () => {
  const row = login(status({ loggedIn: true, authMethod: "claude.ai", loginExpiresAt: new Date(NOW + 30 * DAY).toISOString() }));
  assert.deepEqual([row.name, row.ok, row.warning, row.fix], ["claude login", true, undefined, null]);
  assert.equal(row.detail, `logged in (claude.ai), expires ${new Date(NOW + 30 * DAY).toISOString()}`);
  assert.ok(!JSON.stringify(row).includes("someone@example.com") && !JSON.stringify(row).includes("Secret Org"), "the account's details are not printed");
  assert.equal(login(status({ loggedIn: true, authMethod: "oauth_token" })).detail, "logged in (oauth_token), no time limit");
});

test("HEY-120: an expired login, by flag or by date, is a failure with the fix that names this host", () => {
  for (const over of [{ loggedIn: false }, { loggedIn: true, loginExpiresAt: new Date(NOW - 1000).toISOString() }]) assertExpiredFailure(login(status(over)));
  assert.equal(login(() => ({ status: 1, stdout: JSON.stringify({ loggedIn: false }), stderr: "" })).ok, false);
});

test("HEY-120: a login that ends within 72 hours is a warning with the same fix, and one just past that is a pass", () => {
  const soon = login(status({ loggedIn: true, authMethod: "claude.ai", loginExpiresAt: new Date(NOW + LOGIN_EXPIRING_WITHIN_MS).toISOString() }));
  assert.deepEqual([soon.ok, soon.warning, soon.fix], [true, true, "run `claude auth login` on this host"]);
  assert.match(soon.detail, /within 72 hours/);
  const notSoon = new Date(NOW + LOGIN_EXPIRING_WITHIN_MS + 1000).toISOString();
  assert.equal(login(status({ loggedIn: true, authMethod: "claude.ai", loginExpiresAt: notSoon })).warning, undefined);
});

test("HEY-120: a status that cannot be read, or a claude that cannot start, is a warning that says so, and never a failure", () => {
  const unreadable = [() => ({ status: 0, stdout: "not json", stderr: "" }), () => ({ status: null, stdout: "", stderr: "claude: command not found", spawnError: "ENOENT" }), () => ({ status: 0, stdout: "", stderr: "" })];
  for (const exec of unreadable) assertUnreadableWarning(login(exec as DoctorDependencies["exec"]));
});

function assertExpiredFailure(row: Check): void {
  assert.deepEqual([row.name, row.ok, row.fix], ["claude login", false, "run `claude auth login` on this host"]);
  assert.match(row.detail, /expired/);
}

function assertUnreadableWarning(row: Check): void {
  assert.deepEqual([row.ok, row.warning], [true, true]);
  assert.match(row.detail, /the status could not be read/);
}

function assertTokenWarning(row: Check, why: string): void {
  assert.deepEqual([row.ok, row.warning], [true, true], why);
  assert.match(row.detail, /^the board depends on an interactive login that expires: /);
  assert.ok(row.detail.includes(why), row.detail);
  assert.equal(row.fix, "run `claude setup-token`, put CLAUDE_CODE_OAUTH_TOKEN=<token> in ~/.config/agent-org/claude.env (mode 600), then restart herdr at a quiet moment (docs/guide/install.md)");
  assert.ok(!JSON.stringify(row).includes(SECRET), "the value is never in the row");
}

const token = (file: TokenFile | null, platform: NodeJS.Platform = "linux") => claudeTokenCheck({
  platform, home: "/home/me",
  mode: (path) => { assert.equal(path, "/home/me/.config/agent-org/claude.env"); return file === null ? null : file.mode ?? 0o600; },
  readFile: (path) => { assert.equal(path, "/home/me/.config/agent-org/claude.env"); return file?.text ?? ""; },
  ownedByUser: () => (file === null ? null : file.owned ?? true),
});

test("HEY-120: a mode-600 claude.env of the user's that holds a CLAUDE_CODE_OAUTH_TOKEN line passes, and the row never says the token", () => {
  const row = token({ text: `# the unattended token\nCLAUDE_CODE_OAUTH_TOKEN=${SECRET}\n` })!;
  assert.deepEqual([row.name, row.ok, row.warning, row.fix], ["claude token", true, undefined, null]);
  assert.ok(!JSON.stringify(row).includes(SECRET) && !row.detail.includes("sk-ant"), "the value is never in the row");
});

test("HEY-120: no file, a wrong mode, another owner, or no token line is a warning, never a failure, with the setup-token fix", () => {
  const cases: [string, Parameters<typeof token>[0]][] = [["does not exist", null], ["is mode 644, not 600", { text: `CLAUDE_CODE_OAUTH_TOKEN=${SECRET}\n`, mode: 0o644 }],
    ["is not owned by this user", { text: `CLAUDE_CODE_OAUTH_TOKEN=${SECRET}\n`, owned: false }], ["holds no CLAUDE_CODE_OAUTH_TOKEN= line", { text: `OTHER=${SECRET}\n  CLAUDE_CODE_OAUTH_TOKEN=${SECRET}\n` }]];
  for (const [why, file] of cases) assertTokenWarning(token(file)!, why);
});

test("HEY-120: a file that cannot be read has no token line, and there is no row on a machine the units are not systemd's", () => {
  const unreadable = claudeTokenCheck({ platform: "linux", home: "/home/me", mode: () => 0o600, readFile: () => { throw new Error("EACCES"); } })!;
  assert.deepEqual([unreadable.ok, unreadable.warning], [true, true]);
  assert.equal(token({ text: `CLAUDE_CODE_OAUTH_TOKEN=${SECRET}\n` }, "darwin"), null);
});

const rowsOf = (over: object, file: Parameters<typeof token>[0]) => claudeRows({
  exec: status(over), now: () => NOW, platform: "linux", home: "/home/me",
  mode: () => (file === null ? null : file.mode ?? 0o600), readFile: () => file?.text ?? "", ownedByUser: () => true,
});

test("HEY-120: a shell that is logged out beside a token file the services read is a warning that says so, and without the file it stays a failure", () => {
  const [warned, tokenRow] = rowsOf({ loggedIn: false }, { text: `CLAUDE_CODE_OAUTH_TOKEN=${SECRET}\n` });
  assert.deepEqual([warned.name, warned.ok, warned.warning], ["claude login", true, true]);
  assert.match(warned.detail, /this shell has no token, and the board's services read the one in \.config\/agent-org\/claude\.env/);
  assert.deepEqual([tokenRow.name, tokenRow.ok, tokenRow.warning], ["claude token", true, undefined]);
  assert.equal(rowsOf({ loggedIn: false }, null)[0].ok, false);
  assert.equal(rowsOf({ loggedIn: true }, null).length, 2);
});
