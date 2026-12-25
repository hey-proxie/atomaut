// @ts-check
/** The environment the supervisor of a ticket process gives its command (HEY-387). PURE. */
import { NO_SESSION_BUS, SESSION_BUS_ENV } from "../../lib/session-bus.ts";
import type { ProcessSpec } from "./record.ts";
import { PASSED_ENV } from "./request.ts";

/**
 * What the command of `spec` is given of `unitEnv`, the environment of its unit: what every process is given and what `--env` names, where the unit has it. The session bus is always set, and off where the unit has nothing (HEY-294):
 * unset, a D-Bus client can fall back to `$XDG_RUNTIME_DIR/bus`.
 */
export function commandEnvironment(spec: ProcessSpec, unitEnvironment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const passed = [...PASSED_ENV, ...spec.env].flatMap((name) => (unitEnvironment[name] === undefined ? [] : [[name, unitEnvironment[name]]]));
  return { [SESSION_BUS_ENV]: unitEnvironment[SESSION_BUS_ENV] ?? NO_SESSION_BUS, ...Object.fromEntries(passed) };
}
