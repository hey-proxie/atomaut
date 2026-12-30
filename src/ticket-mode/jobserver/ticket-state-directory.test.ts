/** HEY-249: the trace jobs find the board's socket where ticket mode's settings put it */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { declaredStateDirectory, stateDirectoryOfHostFile, ticketStateDirectoryOf } from "./ticket-state-directory.ts";

test("HEY-249: the state directory is the host file's, a run's file first, else the default under the home", () => {
  const home = temporaryDirectory("state-dir-");
  const [host, run] = ["host.json", "run.json"].map((name) => join(home, name)) as [string, string];
  writeFileSync(host, JSON.stringify({ stateDir: "/srv/host" }));
  writeFileSync(run, JSON.stringify({ stateDir: "/srv/run" }));
  assert.equal(ticketStateDirectoryOf({ ATOMAUT_HOST: host }, home), "/srv/host");
  assert.equal(ticketStateDirectoryOf({ ATOMAUT_HOST: host, ATOMAUT_TICKET_HOST: run }, home), "/srv/run");
  assert.equal(ticketStateDirectoryOf({}, home), join(home, ".local", "state", "atomaut"));
});

test("HEY-600: an absolute stateDir is declared; a relative one, another type, an unreadable or an absent file declares none", () => {
  const home = temporaryDirectory("declared-state-");
  const path = join(home, "host.json");
  const host = (text: string) => {
    writeFileSync(path, text);
    return path;
  };
  const absolute = host(JSON.stringify({ stateDir: "/srv/state" }));
  assert.equal(declaredStateDirectory(absolute), "/srv/state");
  for (const text of [JSON.stringify({ stateDir: "state" }), JSON.stringify({ stateDir: 7 }), "{}", "null", "not json"]) {
    assert.equal(declaredStateDirectory(host(text)), undefined, text);
  }
  const fallback = join(home, ".local", "state", "atomaut");
  assert.equal(stateDirectoryOfHostFile(join(home, "absent.json"), home), fallback);
});
