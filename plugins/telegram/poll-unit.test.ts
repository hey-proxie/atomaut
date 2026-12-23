/**
 * The systemd unit `main` is started by: no listening socket, no secret in it, and the restart policy the refusal exit code needs.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { EXIT } from "../../src/messaging/listen.ts";
import { TOKEN } from "./poll-fixture.ts";

/** The tool's own unit template, not a project file. */
const UNIT = fileURLToPath(new URL("../../host/chairman-listen.service.in", import.meta.url));

describe("the unit (done-when 5)", () => {
  function problemsWith(unit: string): string[] {
    const active = unit.split("\n").filter((line) => !line.trimStart().startsWith("#"));
    const problems = [];
    for (const directive of ["ListenStream", "ListenDatagram", "ListenSequentialPacket", "Port", "Socket", "SocketBindAllow", "EnvironmentFile"]) {
      if (active.some((line) => line.trimStart().startsWith(`${directive}=`))) problems.push(`has ${directive}`);
    }
    if (active.some((line) => /^Environment=.*(TOKEN|SECRET|PASSWORD|KEY)/i.test(line.trim()))) problems.push("has a secret-named Environment");
    if (active.some((line) => /\d{6,}:[\w-]{20,}/.test(line))) problems.push("has a token-shaped string");
    return problems;
  }

  test("the unit has no ListenStream, no Port and no secret", () => {
    assert.deepEqual(problemsWith(readFileSync(UNIT, "utf8")), []);
  });

  test("POSITIVE CONTROL: the same check finds each of them in a unit that has them", () => {
    const bad = `[Service]\nListenStream=8080\nPort=80\nEnvironment=BOT_TOKEN=abc\nExecStart=/bin/true --token ${TOKEN}\nEnvironmentFile=/x\n`;
    assert.deepEqual(problemsWith(bad), ["has ListenStream", "has Port", "has EnvironmentFile", "has a secret-named Environment", "has a token-shaped string"]);
  });

  test("it is Type=simple, restarts on failure and not on a refusal, and starts the listener by the script's name", () => {
    const unit = readFileSync(UNIT, "utf8");
    assert.match(unit, /^Type=simple$/m);
    assert.match(unit, /^Restart=on-failure$/m);
    assert.match(unit, new RegExp(`^RestartPreventExitStatus=${EXIT.refused}$`, "m"));
    assert.match(unit, /^ExecStart=%h\/\.local\/bin\/pnpm run messaging:listen$/m);
  });
});
