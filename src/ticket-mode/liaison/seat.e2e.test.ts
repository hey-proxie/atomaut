// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr is a fake held in memory, or a script on a temporary PATH; the voice provider is only named in a host file and nothing reads a secret
/**
 * HEY-104, STEP 2: THE BOARD KEEPS THE LIAISON SEAT OF A TICKET-ONLY HOST.
 *
 * Each case drives the seat's sweep over `fake-herdr.ts`, which records every call, with a host file on disk that a test changes between sweeps: the seat is read from the host file each time, never cached.
 * `host` is the host file's `tickets.messaging`; `session` is `tickets.herdrSession`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { boardSeat, SESSION } from "./seat.test.support.ts";
import { LIAISON_SEAT } from "./seat.ts";

const INTERRUPT = fileURLToPath(new URL("../../sessions/interrupt-session.ts", import.meta.url));

test("scenario 3: the stop intent, `interrupt:session liaison`, reaches the seat the board started and sends it Escape", async () => {
  const board = boardSeat();
  await board.sweep();
  board.status.set(LIAISON_SEAT, "working");
  const listing = board.herdr.run(["--session", SESSION, "workspace", "list"]);
  const directory = temporaryDirectory("liaison-stop-");
  const log = join(directory, "calls");
  writeFileSync(join(directory, "herdr"), `#!/bin/sh\necho "$@" >> "${log}"\ncase "$*" in *"workspace list"*) echo '${listing}';; esac\n`);
  chmodSync(join(directory, "herdr"), 0o755);
  const environment = { PATH: `${directory}:${process.env.PATH ?? ""}`, HOME: directory, ATOMAUT_HOST: board.hostFile };
  const ran = spawnSync(process.execPath, [INTERRUPT, LIAISON_SEAT], { env: environment, encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.stdout.trim(), "interrupt:session liaison: interrupted");
  assert.deepEqual(readFileSync(log, "utf8").split("\n").filter(Boolean), [`--session ${SESSION} workspace list`, `--session ${SESSION} agent send-keys liaison esc`]);
});
