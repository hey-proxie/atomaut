/**
 * WHAT LETS A SUITE START, OR HOLDS IT, IN A TEST (HEY-552): never the host's board. A suite's run is given a lease and no board, a board of this process's own on a made-up host, or the figures of a made-up host
 * that no board answers.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { HostLook } from "../../suite-slots/parked-lease.types.ts";
import { SLOT_DIR_ENV } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { hostSample } from "../../ticket-mode/host-pressure/samples.test.support.ts";
import { asked, madeUpDesk, socketStateDirectory } from "../../ticket-mode/jobserver/desk.test.support.ts";
import { jobserverSocket, serveJobserver } from "../../ticket-mode/jobserver/socket.ts";
import type { BoardEnvironment, HeldHost, HostFile, Pressure, ServedBoard } from "./suite-board.test.support.types.ts";

/** A pid above any the kernel gives: the `budget run` whose lease the runs of a test are under. */
export const LEASE_PID = 999_999_999;

const environmentOf = (file: string, lease: string | undefined): BoardEnvironment => ({ ATOMAUT_HOST: file, ATOMAUT_TICKET_HOST: undefined, ATOMAUT_BUDGET_RUN: lease, ATOMAUT_BUDGET_JOBS: undefined });

/** The environment of a run that has a lease where no board listens: it starts unless this machine is under pressure or short of its floor, or at once when no other suite runs. */
export const noBoard = (): BoardEnvironment => environmentOf(hostFile().file, `${LEASE_PID}:check`);

/**
 * Give this process a slot folder that no other test file writes to, and answer it. All the files of an rstest run share one, and since no count keeps their suites from running at once (HEY-552), a file that
 * asserts that the folder's slots are free needs its own.
 */
export function ownSlotFolder(): string {
  const folder = temporaryDirectory("suite-slots-");
  process.env[SLOT_DIR_ENV] = folder;
  return folder;
}

/** A look at a calm made-up host with memory to spare, for a run that no board answers: a test is not held by this machine's figures. */
export const calmLook = async (): Promise<HostLook> => ({ sample: hostSample(), state: { state: "calm", why: "made up", quiet: 0 } });

/** A host file that names a state directory of its own, and that directory. It maps one repository, without which a `budget run` takes it for none. */
function hostFile(): HostFile {
  const state = socketStateDirectory();
  const file = join(temporaryDirectory("suite-host-"), "host.json");
  writeFileSync(file, JSON.stringify({ stateDir: state, clones: { "made-up": state } }));
  return { file, state };
}

/** A made-up desk served on a socket of its own, holding the lease of the runs given `env`. `block` holds every suite that asks from then, and `open` lets them start. */
export async function servedBoard(): Promise<ServedBoard> {
  const { file, state } = hostFile();
  const { desk, world } = madeUpDesk();
  world.units[LEASE_PID] = "agent-org-run-HEY_1";
  const served = await serveJobserver(jobserverSocket(state), desk);
  asked(desk, { pid: LEASE_PID, jobs: 4, name: "check" });
  return { env: environmentOf(file, `${LEASE_PID}:check`), desk, ...pressureOn({ desk, world }), close: () => served.close() };
}

/** What puts the host of the desk that is `made` under pressure, and lifts it. */
export function pressureOn(made: ReturnType<typeof madeUpDesk>): Pressure {
  const { desk, world } = made;
  const calm = world.state;
  const block = (): void => void Object.assign(world, { state: { state: "pressure", why: "made up", quiet: 0 } });
  const open = (): void => {
    Object.assign(world, { state: calm });
    desk.serve();
  };
  return { block, open };
}

/** A host that no board answers, for a run in this process: it has a socket that nobody listens on, and `look` shows it under pressure until `open`. */
export function heldHost(): HeldHost {
  const { file, state } = hostFile();
  writeFileSync(jobserverSocket(state), "");
  let isOpen = false;
  const look = async (): Promise<HostLook> => ({ sample: hostSample(), state: { state: isOpen ? "calm" : "pressure", why: "made up", quiet: 0 } });
  return { env: environmentOf(file, undefined), look, open: () => { isOpen = true; } };
}
