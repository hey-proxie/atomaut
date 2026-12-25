/** A stand-in machine for the restart watch's tests (HEY-374): its service manager, logs, clock and sample file. No program is started. */
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { type ServiceName, type Unit, unitFor } from "../service.ts";
import { stubServices } from "../update/update-fixture.ts";
import type { RestartSeams } from "./finding.ts";
import { reportRestarts } from "./report.ts";
import { samplesPath } from "./samples.ts";

const LOG = "starting\nProjectDeclarationRefusal: host.json: field primary REFUSED: it is missing\n    at file:///x.ts:1\n}\nNode.js v24.7.0\n";
export const MINUTE = 60_000;

type Runs = Partial<Record<ServiceName, number>>;
type Loaded = Readonly<{ units: Record<string, Unit>; counts: Runs; state: string; log: string; platform: "darwin" | "linux" }>;

/** The service manager and journal of the loaded services, as `run` answers them: each of `units` has started `counts` times, is in `state` and logs `log` on `platform`. */
const answering = ({ units, counts, state, log, platform }: Loaded) => (file: string, args: string[]) => {
  const name = Object.keys(units).find((key) => args.join(" ").includes(units[key]!.id)) as ServiceName | undefined;
  if (name === undefined) return { status: 113, stdout: "", stderr: "" };
  if (file === "journalctl") return { status: 0, stdout: log, stderr: "" };
  const stdout = platform === "darwin" ? `\tstate = ${state}\n\truns = ${counts[name]}\n\tlast exit code = 1\n` : `NRestarts=${counts[name]}\nExecMainStatus=1\nActiveState=${state}\n`;
  return { status: 0, stdout, stderr: "" };
};

/** A machine of `platform` whose named services are loaded with the `runs` given, in the `state` given and logging `log`, and whose sample file holds what the last update wrote. */
export function machine(runs: Runs, { state = "waiting", log = LOG, platform = "darwin" as "darwin" | "linux" } = {}) {
  const stub = stubServices(tmpDir("restart-watch-"), {}, platform);
  const counts = { ...runs };
  const units = Object.fromEntries(Object.keys(runs).map((name) => [name, unitFor(name as ServiceName, stub.services)]));
  for (const unit of Object.values(units)) stub.files.set(unit.path, unit.text);
  const clock = { minute: 0 };
  const seams: RestartSeams = { services: { ...stub.services, run: answering({ units, counts, state, log, platform }) }, now: () => clock.minute * MINUTE, readTail: () => log, writeAtomic: (path, text) => { stub.files.set(path, text); } };
  const update = (minute: number, next: Runs) => { clock.minute = minute; Object.assign(counts, next); return reportRestarts(seams); };
  const written = () => stub.files.get(samplesPath(stub.services.env, stub.services.home));
  return { seams, update, written };
}
