// @ts-check
/**
 * CHECK THE WEB TERMINAL (A11-66).
 */

import type { TicketSettings } from "../../../ticket-mode/settings/settings.ts";
import type { DoctorDeps } from "../doctor-dependencies.types.ts";
import { ok, withRepair, failed } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import { loopbackPort, DEFAULT_TERMINAL_PORT, terminalAddress } from "../../terminal.ts";
import { registeredCheck } from "./service-rows.ts";
import { startRepair } from "../atomaut-repairs.ts";
import type { Repair } from "../../../plugins/manifest.ts";
import { guardedRepair } from "../doctor-repair.ts";
import { namedBlock } from "./host-file-rows.ts";

const ONBOARD_TERMINAL = "run `atomaut onboard`, which installs herdr web ui, writes `tickets.terminal` and starts the terminal service";

/**
 * `tickets.terminal` points at this machine's terminal service, which is registered and answers its health route.
 * @param settings the ticket settings, or null when none are set
 * @param deps the doctor's dependencies: service state, the health probe and repairs
 */
export async function terminalChecks(settings: TicketSettings | null, deps: DoctorDeps): Promise<Check[]> {
  const address = settings?.terminal ?? null;
  if (address !== null && loopbackPort(address) === null) return [ok("terminal address", `tickets.terminal is ${address}, served by another machine`)];
  const port = loopbackPort(address) ?? DEFAULT_TERMINAL_PORT;
  const state = deps.serviceState("terminal");
  const registered = registeredCheck("terminal", deps, { state });
  const answering = await deps.healthy(port);
  return [terminalAddressCheck(address, deps), registered.ok ? registered : { ...registered, fix: `${registered.fix}; if it refuses, ${ONBOARD_TERMINAL}` }, answeringCheck({ answering, port, state, deps })];
}

function terminalAddressCheck(address: string | null, deps: DoctorDeps): Check {
  return address === null
    ? withRepair(failed("terminal address", "tickets.terminal is not set, so the board links no run to its terminal", ONBOARD_TERMINAL), terminalAddressRepair(deps))
    : ok("terminal address", `tickets.terminal is ${address}`);
}

function answeringCheck({ answering, port, state, deps }: Readonly<{ answering: boolean; port: number; state: ReturnType<DoctorDeps["serviceState"]>; deps: DoctorDeps }>): Check {
  return answering
    ? ok("terminal answering", `http://127.0.0.1:${port}/api/health answers`)
    : withRepair(failed("terminal answering", `nothing answers http://127.0.0.1:${port}/api/health`, "read the terminal service's log (`journalctl --user -u agent-org-terminal` on Linux, `~/.atomaut/logs/terminal.log` on macOS), then run `atomaut start terminal`"),
      startRepair(deps, "terminal", state));
}

/**
 * `tickets.terminal`'s repair: the address onboard writes, this machine's terminal on its default port, in the exposure block where onboard puts it.
 * A block with no `provider` is one the settings reader refuses, so onboard writes the exposure block whole.
 * @param deps the doctor's dependencies, whose repairs edit the host file
 */
function terminalAddressRepair(deps: DoctorDeps): Repair | undefined {
  const { repairs } = deps;
  if (repairs === undefined) return undefined;
  const address = terminalAddress(DEFAULT_TERMINAL_PORT);
  return guardedRepair(`write tickets.providers.exposure.terminal as ${address}`, () => {
    const backup = repairs.editHostFile((host) => {
      if (namedBlock(host, "exposure") === null) throw new Error("the host file has no exposure block that names its provider to put the terminal in: run `atomaut onboard`, which writes it");
      return [{ path: ["tickets", "providers", "exposure", "terminal"], value: address }];
    });
    return `wrote tickets.providers.exposure.terminal as ${address}, and the old host file is kept at ${backup ?? "no backup"}`;
  });
}
