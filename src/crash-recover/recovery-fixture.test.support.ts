/**
 * The checkouts, the stand-in git, the agents and the ports the recovery's tests run on.
 */
import { join } from "node:path";

import type { Ports, PortsFixture, PortsOverrides, SeenEntry } from "../crash-recover.types.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { withoutKeys } from "../lib/values/without-keys.ts";
import type { HerdrAgent } from "./pane-plan.types.ts";
import type { Heard, ResumedRole } from "./recovery-fixture.test.support.types.ts";
import { layCheckout, memoryRepairGit } from "./repair-git-memory.test.support.ts";

/** The checkouts the fixtures made, which the stand-in git answers for (`crash-recover/repair-git.e2e.test.ts` holds it to git). */
const checkouts: Record<string, Readonly<Record<string, string>>> = {};
export const repairing = memoryRepairGit(checkouts);
export const git = repairing.git;

const FILES = { "project.json": '{"a":1}\n', "notes.md": "notes\n", "empty-by-design.txt": "" };

/** A clone with `project.json` and `notes.md` committed non-empty. */
export function fixture() {
  const root = temporaryDirectoryForFile("crash-recover-");
  const clone = join(root, "clone");
  layCheckout(clone, FILES);
  checkouts[clone] = FILES;
  return { root, clone };
}

export const agent = (name: string, over: Partial<HerdrAgent> = {}): HerdrAgent => ({
  name, pane_id: `p-${name}`, agent_session: { agent: "claude", value: "11111111-2222-3333-4444-555555555555" }, ...over,
});

export function ports(over: PortsOverrides): PortsFixture {
  const calls: string[][] = [];
  const said: string[] = [];
  const woke: string[] = [];
  const rest = withoutKeys(over, "checkouts", "agents", "unclean");
  const dependencies: Ports = { ...sensorStandIns(over), ...seenStandIns(), ...actionStandIns(over, calls, { said, woke }), ...rest } as Ports;
  return { deps: dependencies, calls, said, woke };
}

function sensorStandIns(over: PortsOverrides) {
  return {
    now: () => 1_000_000, pstoreIds: () => (over.unclean ? ["1791741935"] : []), readPstore: () => "a\nb\nlast words\n", journalText: () => "",
    git, checkouts: () => over.checkouts, asideDir: join(over.checkouts[0], "..", "aside"),
  };
}

function seenStandIns() {
  let seen: SeenEntry[] = [];
  return { seenPath: "", readSeen: () => seen, writeSeen: (s: SeenEntry[]) => { seen = s; } };
}

/**
 * The ports that act, which record what they were asked to do.
 * @param over the fixture's overrides, for the agents it lists
 * @param calls where a herdr call or a reset is recorded
 * @param heard where what was announced and what woke ceo are recorded
 */
function actionStandIns(over: PortsOverrides, calls: string[][], heard: Heard) {
  return {
    herdrAgents: () => over.agents ?? [], herdr: (a: string[]) => { calls.push(a); },
    seatProfiles: () => new Map([["ceo", { model: "opus", effort: "high" }]]), traced: () => new Map(),
    prepare: async () => {}, flagsFor: (a: ResumedRole) => [a.role === "seat" ? "--seat-flags" : "--worker-flags"], hostPath: () => "/fixture/host.json",
    resetFailed: () => { calls.push(["reset-failed"]); }, announce: (t: string) => { heard.said.push(t); }, fileIncident: () => {}, wakeCeo: (t: string) => { heard.woke.push(t); }, log: () => {},
  };
}
