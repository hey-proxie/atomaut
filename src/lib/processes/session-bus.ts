// @ts-check
/**
 * The session bus is OFF in what the board starts for a run (HEY-294). A program that reaches it can ask the user manager for a scope of its own, as Chromium does (`app-org.chromium.Chromium-<pid>.scope`), and the board then
 * neither counts its memory for the run nor finds it when the run ends. `systemd-run --user` and `systemctl --user` do not use this bus; `busctl --user` does, and {@link withSessionBus} gives it back to the callers that need it.
 *
 * THE VARIABLE IS SET TO `disabled:`, NEVER UNSET: without it a D-Bus client can fall back to `$XDG_RUNTIME_DIR/bus`.
 */
export const SESSION_BUS_ENV = "DBUS_SESSION_BUS_ADDRESS";
export const NO_SESSION_BUS = "disabled:";

/** `environment` with the user's real bus back where the bus is off and the runtime directory is known; any other `environment` as it is. PURE. */
export function withSessionBus(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const runtime = environment.XDG_RUNTIME_DIR;
  return runtime !== undefined && environment[SESSION_BUS_ENV] === NO_SESSION_BUS ? { ...environment, [SESSION_BUS_ENV]: `unix:path=${runtime}/bus` } : environment;
}
