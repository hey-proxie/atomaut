/** The stage's process over a stand-in for systemd. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { ProcessMachine } from "../../ticket-process/machine.types.ts";
import { stageProcess } from "./live-seams.ts";

function standIn() {
  const live = new Set<string>();
  const launched: string[][] = [];
  const machine = {
    liveUnits: async () => [...live],
    launch: async (commandArguments: readonly string[]) => {
      launched.push([...commandArguments]);
      live.add(commandArguments.find((each) => each.startsWith("--unit="))?.slice("--unit=".length) ?? "");
    },
    stop: async (unit: string) => { live.delete(unit); },
    lock: () => ({ release: () => {} }),
    wait: async () => {},
    now: () => 1000,
    callerUnit: () => null,
    portProblem: async () => null,
  } as unknown as ProcessMachine;
  return { machine, launched };
}

test("HEY-641: the stage runs as its ticket's process, given the host file by name, and is stopped by it", async () => {
  const folder = join(temporaryDirectory("competition-seams-"), "NBF-1");
  mkdirSync(folder, { recursive: true });
  const { machine, launched } = standIn();
  const stage = stageProcess({ env: { ATOMAUT_HOST: "/h/host.json" }, cwd: folder, stateDir: "", machine, out: () => {}, err: () => {} });
  await stage.start({ key: "NBF-1", ticketDir: folder, request: "/r/request.json", minutes: 30 });

  assert.equal(await stage.isLive("NBF-1"), true);
  assert.ok(launched[0].includes("--setenv=ATOMAUT_HOST"));
  const spec = JSON.parse(readFileSync(join(folder, "processes", "competition", "spec.json"), "utf8"));
  assert.match(spec.command.join(" "), /competition\/stage-main\.ts \/r\/request\.json$/);
  assert.equal(spec.limit, "40m");
  await stage.stop("NBF-1", folder);
  assert.equal(await stage.isLive("NBF-1"), false);
});
