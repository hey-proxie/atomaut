/**
 * The failed units of the board's own host (HEY-330), asked of systemd with no synchronous call: the enabled ones that are ours, and those an enabled timer runs (HEY-344). "Disabled on purpose" is read from systemd, so nothing has to be recorded.
 * @module
 */
import { dirname } from "node:path";
import { portHolder } from "../../install/terminal-holder/holder.ts";
import type { PortHolder } from "../../install/terminal-holder/index.types.ts";
import { unitEnvironment } from "../../install/service/unit-environment.ts";
import { TERMINAL_UNIT } from "./items.ts";
import type { DownUnit } from "./items.types.ts";
import type { OwnUnit, Shown, UnitsDownSeams } from "./own-host.types.ts";

const OURS = ["atomaut-", "monitoring-"];
const ENABLED: ReadonlySet<string> = new Set(["enabled", "enabled-runtime"]);
const PROPERTIES = "Id,ActiveState,UnitFileState,FragmentPath,InactiveEnterTimestamp";

/**
 * The failed units of ours that are enabled, or whose timer is. THROWS when systemd does not answer: an unanswered question must not read as "all units run".
 * @param seams the machine
 */
export async function failedUnits(seams: UnitsDownSeams): Promise<OwnUnit[]> {
  if (seams.platform !== "linux") return [];
  const listed = await answered(seams, ["list-units", "--state=failed", "--all", "--plain", "--no-legend"]);
  const names = listed.split("\n").map((line) => line.trim().split(/\s+/, 1)[0] ?? "").filter((name) => name !== "");
  if (names.length === 0) return [];
  const shown = await answered(seams, ["show", "--timestamp=unix", `--property=${PROPERTIES}`, ...names]);
  const prefixes = [...OURS, seams.prefix].filter((prefix) => prefix !== "");
  const ours = shown.split(/\n\n+/).map(propertiesOf).filter((unit) => isOurFailed(unit, prefixes, seams.installedDir));
  const timed = await timedUnits(seams, ours);
  return ours.filter((unit) => isEnabled(unit) || timed.has(unit.Id)).map((unit) => ({ ...ownUnitOf(unit), ...(timed.has(unit.Id) ? { timer: true as const } : {}) }));
}

const isEnabled = ({ UnitFileState = "" }: Shown): boolean => ENABLED.has(UnitFileState);
const timerOf = (service: string): string => service.replace(/\.service$/, ".timer");

/** Those of `units` that are static services, which only something else starts, and whose timer is enabled, asked of `seams`. */
async function timedUnits(seams: UnitsDownSeams, units: readonly Shown[]): Promise<ReadonlySet<string>> {
  const services = units.filter(({ Id = "", UnitFileState }) => UnitFileState === "static" && Id.endsWith(".service")).map(({ Id = "" }) => Id);
  if (services.length === 0) return new Set();
  const shown = await answered(seams, ["show", "--property=Id,UnitFileState", ...services.map(timerOf)]);
  const enabled = new Set(shown.split(/\n\n+/).map(propertiesOf).filter(isEnabled).map(({ Id }) => Id));
  return new Set(services.filter((service) => enabled.has(timerOf(service))));
}

async function answered({ systemctl }: UnitsDownSeams, arguments_: readonly string[]): Promise<string> {
  const { status, stdout, stderr } = await systemctl(["--user", ...arguments_]);
  if (status !== 0) throw new Error(`systemctl ${arguments_[0]} exited ${status}: ${stderr.trim()}`);
  return stdout;
}

const propertiesOf = (block: string): Shown =>
  Object.fromEntries(block.split("\n").filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));

function isOurFailed({ Id = "", ActiveState, FragmentPath = "" }: Shown, prefixes: readonly string[], installedDirectory: string): boolean {
  return ActiveState === "failed" && dirname(FragmentPath) === installedDirectory && prefixes.some((prefix) => Id.startsWith(prefix));
}

function ownUnitOf({ Id = "", FragmentPath = "", InactiveEnterTimestamp = "" }: Shown): OwnUnit {
  const seconds = Number(InactiveEnterTimestamp.replace(/^@/, ""));
  return { unit: Id, since: seconds > 0 ? seconds * 1000 : null, path: FragmentPath };
}

/**
 * Who holds the port of the failed terminal `own`, from outside its unit: nothing for another unit, a free port or one that cannot be read. It walks `/proc` on the board's thread, so the caller asks seldom.
 * @param own the failed unit
 * @param seams the machine
 */
export function holderOf(own: OwnUnit, seams: UnitsDownSeams): Pick<DownUnit, "port" | "holder" | "pid"> {
  if (own.unit !== TERMINAL_UNIT) return {};
  const port = portOf(own.path, seams);
  const holder = port === null ? null : portHolder(port, own.unit, seams.portHost);
  return port === null || holder === null ? {} : { port, ...heldBy(holder, seams.uid) };
}

/** The port the terminal's unit file at `path` sets, as `seams` read it, or null. */
function portOf(path: string, seams: UnitsDownSeams): number | null {
  const port = Number(unitEnvironment({ manager: "systemd", path, companion: null, interval: false }, seams.read)?.PORT);
  return port > 0 ? port : null;
}

/** What of `holder` travels: enough to say which command, if any, hands the port over, to a user `uid`. */
function heldBy(holder: PortHolder, uid: number): Pick<DownUnit, "holder" | "pid"> {
  const { unit, pid } = holder;
  const isOurs = holder.uid === uid && pid !== null && (unit === null || holder.isUserUnit);
  return { ...(unit === null ? {} : { holder: unit }), ...(isOurs ? { pid } : {}) };
}
