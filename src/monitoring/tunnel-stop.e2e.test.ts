/**
 * HEY-592: how `tunnel.sh` ends. A stop on purpose ends clean, so that an update leaves no failed unit; a tunnel that ends by itself keeps ssh's status, so that it still counts as a failure. The real script runs
 * over stand-ins for ssh, which ends with 255 on SIGTERM as ssh does, and ssh-keyscan.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { serviceText, tunnelScript } from "./render.ts";

const KEY = "ssh-ed25519 MADEUP";

/** `-G` answers the settings, the release answers nothing, and the tunnel records itself, then stays or ends as `ending` says. */
const ssh = (ending: string): string => `#!/bin/sh
case " $* " in
  *" -G "*) echo 'port 22'; echo 'hostname 127.0.0.1'; exit 0 ;;
  *" release "*) exit 0 ;;
esac
${ending}
`;

/** Stays until it is told to stop, and then ends as ssh does. */
const STAYS = `trap 'kill $! 2>/dev/null; exit 255' TERM
sleep 30 &
: > "$(dirname "$0")/opened"
wait`;

const groups: number[] = [];
after(() => {
  for (const group of groups) {
    try {
      process.kill(-group, "SIGKILL");
    } catch {
      // the group has ended
    }
  }
});

/** Asserts that `signal`, sent to the script alone, ends it clean and leaves nothing of the tunnel. */
async function assertStops(signal: NodeJS.Signals): Promise<void> {
  const run = tunnel(STAYS);
  await opened(run.opened);
  run.child.kill(signal);
  assert.equal(await run.ended, 0, signal);
  await sleep(100);
  assert.throws(() => process.kill(-run.group, 0), "nothing of the tunnel is left");
}

/** The real script, running in a process group of its own as a unit's processes do, over an ssh that ends as `ending` says. */
function tunnel(ending: string) {
  const directory = temporaryDirectory("tunnel-stop-");
  const stubs = { ssh: ssh(ending), "ssh-keyscan": `#!/bin/sh\ncat >/dev/null\necho '127.0.0.1 ${KEY}'\n`, systemctl: "#!/bin/sh\nexit 1\n" };
  for (const [name, text] of Object.entries(stubs)) {
    writeFileSync(join(directory, name), text);
    chmodSync(join(directory, name), 0o755);
  }
  writeFileSync(join(directory, "tunnel.sh"), tunnelScript());
  writeFileSync(join(directory, "tunnel.known_hosts"), `tunnel ${KEY}\n`);
  const child = spawn("sh", [join(directory, "tunnel.sh")], { detached: true, stdio: "ignore", env: { ...process.env, PATH: `${directory}:${process.env.PATH ?? ""}` } });
  const group = child.pid ?? 0;
  groups.push(group);
  const ended = new Promise<number | string | null>((resolve) => child.once("exit", (code, signal) => resolve(code ?? signal)));
  return { child, group, ended, opened: join(directory, "opened") };
}

async function opened(file: string): Promise<void> {
  for (let tries = 0; tries < 200 && !existsSync(file); tries += 1) await sleep(50);
  assert.ok(existsSync(file), "the tunnel opened");
}

test("HEY-592: a stop of every process of the unit ends the script clean, though ssh ends with 255", async () => {
  const run = tunnel(STAYS);
  await opened(run.opened);
  process.kill(-run.group, "SIGTERM");
  assert.equal(await run.ended, 0);
});

test("HEY-592: a stop of the script alone, or a Ctrl-C, ends ssh with it and ends clean", async () => {
  await assertStops("SIGTERM");
  await assertStops("SIGINT");
});

test("HEY-592: a tunnel that ends by itself keeps ssh's status, and the unit takes no status but 0 as success", async () => {
  assert.equal(await tunnel("exit 255").ended, 255);
  const unit = serviceText("monitoring-tunnel.service", { DIR: "/d", TARGET: "agents" });
  assert.doesNotMatch(unit, /SuccessExitStatus|ExecStart=-/);
});
