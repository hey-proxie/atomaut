// @ts-check
/** A jobserver over a host that a test moves. */
import type { SampleSeams } from "../../host-pressure/sample.types.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { socketStateDirectory,UNIT_A } from "../desk.test.support.ts";
import { Jobserver } from "../service.ts";
import type { Alive, Host } from "../service.types.ts";

export const ENTRY = { phase: "running", ticket: { key: "HEY-1", description: "", projectSummary: "github.com/me/atomaut", labels: [{ name: "Feature" }] } } as unknown as Entry;
export const QUEUE = { entries: [ENTRY] } as unknown as Queue;

/** A jobserver over `host` that keeps its socket and peaks in `stateDirectory` and asks `isAlive` of a process, and what it logs. */
export const keysOfQueue = () => ({ queue: QUEUE, clones: ["atomaut"], plans: false });

export function made(host: Host, stateDirectory: string = socketStateDirectory(), isAlive: Alive = () => true) {
  const logged: string[] = [];
  const jobserver = new Jobserver({ stateDir: stateDirectory, keys: keysOfQueue, log: (line) => { logged.push(line); }, seams: seams(host), unitOf: () => UNIT_A, isAlive, settleMs: 0 });
  return { jobserver, logged, stateDirectory };
}

/** The reads of the machine `host`. */
export function seams(host: Host): SampleSeams {
  return { ...cgroups(host), ...figures(host), pressure: async () => psiOf(host) };
}

/** The slice and its scopes, as `host` has them. */
const cgroups = (host: Host): Pick<SampleSeams, "sliceDir" | "list" | "read"> => ({
  sliceDir: async () => "/slice",
  list: async () => Object.keys(host.scopes),
  read: async (path) => {
    if (path.endsWith("memory.current")) return `${host.scopes[path.split("/", 3)[2]]}\n`;
    return path.endsWith("memory.stat") ? "anon 1\n" : "";
  },
});

/** The rest of what a sample reads of `host`. */
const figures = (host: Host): Pick<SampleSeams, "meminfo" | "load" | "cores" | "freeBytes" | "now"> => ({
  meminfo: async () => "MemTotal: 32000000 kB\nMemAvailable: 24000000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n",
  load: () => 1,
  cores: () => host.cores ?? 8,
  freeBytes: () => 1000,
  now: () => host.clock,
});

/** The pressure file of a host that stalls `some` percent. Throws when it is `broken`. */
function psiOf({ broken, some }: Host): string {
  if (broken) throw new Error("ENOENT: no /proc/pressure");
  return `some avg10=${some} avg60=0.00 avg300=0.00 total=0\n`;
}
