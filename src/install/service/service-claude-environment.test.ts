// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the units are built from injected deps and nothing is installed, written or started
/** HEY-120: the systemd units of herdr and the instance read the host's Claude token from an optional EnvironmentFile, and the token is never written into a unit, an argument or an Environment= line. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMANDS } from "../../commands.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { CLAUDE_ENV_LINE, SERVICE_NAMES, unitFor, type ServiceDependencies, type ServiceName } from "../service.ts";

function assertOneLineInService(name: "herdr" | "instance"): void {
  const text = textOf(name, machine("linux"))!;
  assert.equal(text.split("\n").filter((line) => line.startsWith("EnvironmentFile=")).length, 1, `${name}: one line`);
  assert.ok(text.indexOf(CLAUDE_ENV_LINE) < text.indexOf("[Install]") && text.indexOf(CLAUDE_ENV_LINE) > text.indexOf("[Service]"), `${name}: in its [Service] section`);
}

const textOf = (name: ServiceName, dependencies: ServiceDependencies): string | null => {
  try {
    return unitFor(name, dependencies).text;
  } catch {
    return null;
  }
};

test("HEY-120: the herdr and instance units carry the one optional EnvironmentFile line, and no other unit does", () => {
  assert.equal(CLAUDE_ENV_LINE, "EnvironmentFile=-%h/.config/agent-org/claude.env", "the leading - makes the file optional: a host with no token starts as it did");
  const withLine = SERVICE_NAMES.filter((name) => textOf(name, machine("linux"))?.split("\n").includes(CLAUDE_ENV_LINE));
  assert.deepEqual(withLine.toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["herdr", "instance"]);
  for (const name of (["herdr", "instance"] as const)) assertOneLineInService(name);
});

test("HEY-120: a token in the environment of the process that writes the unit is never an Environment= value or an argument of any unit", () => {
  const secret = "sk-ant-oat01-THE-SECRET-TOKEN";
  const dependencies = machine("linux", { CLAUDE_CODE_OAUTH_TOKEN: secret });
  for (const name of SERVICE_NAMES) assert.ok(!(textOf(name, dependencies) ?? "").includes(secret), `${name}'s unit does not carry the token`);
});

test("HEY-120: a macOS launchd unit is not changed: it has no EnvironmentFile", () => {
  for (const name of (["herdr", "instance"] as const)) assert.ok(!(textOf(name, machine("darwin")) ?? "").includes("EnvironmentFile"), name);
});

function machine(platform: NodeJS.Platform, environment: NodeJS.ProcessEnv = {}): ServiceDependencies {
  const home = temporaryDirectory("service-claude-env-");
  return { platform, env: { PATH: "/opt/bin:/usr/bin", ...environment }, home, uid: 501, node: "/opt/node/bin/node", toolRoot: "/opt/agent-org", commands: COMMANDS, user: "alice",
    exists: () => true, read: (path: string) => (path.endsWith("host.json") ? "{}" : null), write: () => {}, run: () => ({ status: 0, stdout: "", stderr: "" }) } as unknown as ServiceDependencies;
}
