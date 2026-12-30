/** A host that is made up at the level of what a sample reads through, for the callers that look once (HEY-605). */
import type { SampleSeams } from "../sample.types.ts";
import { GB } from "../samples.test.support.ts";
import type { ConfinedHost, LoneHost, MadeHost } from "./lone-host.test.support.types.ts";

/** The text of `/proc/stat` with `busy` ticks of `total`. */
export const statText = (busy: number, total: number): string => `cpu  ${busy} 0 0 ${total - busy} 0 0 0 0\n`;

/** Two readings of `/proc/stat` with `share` of the processors in use between them. */
export const readingsAt = (share: number): string[] => [statText(1000, 10_000), statText(1000 + Math.round(share * 3200), 13_200)];

/** A host with a load of 53 and `cpu some` 40%, both made by one pinned run, and `share` of its processors in use. `fresh` gives seams that have read nothing yet, as each new process has. */
export function confinedHost(share: number): ConfinedHost {
  return { fresh: () => loneHost({ load: 53, cpuSome: 40, processors: readingsAt(share), run: { unit: "agent-org-run-HEY_1", bytes: GB, isPinned: true } }).seams };
}

/** The seams of the host `host` describes, of 16 cores, and how often `/proc/stat` was read through them. */
export function loneHost(host: LoneHost = {}): MadeHost {
  const stat = statReader(host.processors ?? readingsAt(0.3));
  const seams: SampleSeams = {
    ...figureSeams(host),
    sliceDir: async () => "/slice",
    list: async () => (host.run === undefined ? [] : [`${host.run.unit}-1.scope`]),
    read: async (path) => fileOf(host, path),
    children: async () => [],
    processorStat: stat.read,
  };
  return { seams, statReads: stat.count };
}

/** A reader of `/proc/stat` that gives `texts` in turn, the last one again after that, and counts its reads. */
function statReader(texts: readonly (string | null)[]) {
  let reads = 0;
  const read = async (): Promise<string> => {
    const text = texts[Math.min(reads, texts.length - 1)];
    reads += 1;
    if (text === null || text === undefined) throw new Error("refused");
    return text;
  };
  return { read, count: () => reads };
}

/** The seams of `host` that give a figure, not a file of a scope. */
function figureSeams(host: LoneHost) {
  const some = { memory: host.memorySome ?? 0, cpu: host.cpuSome ?? 0, io: 0 };
  return {
    meminfo: async () => meminfoOf(host),
    pressure: async (resource: keyof typeof some) => `some avg10=${some[resource]} avg60=0 avg300=0 total=0\nfull avg10=0 avg60=0 avg300=0 total=0\n`,
    load: () => host.load ?? 1,
    cores: () => 16,
    freeBytes: () => 0,
    now: () => 0,
  };
}

/** The text of `/proc/meminfo` of `host`. */
function meminfoOf(host: LoneHost): string {
  const figures = { MemTotal: host.totalBytes ?? 32 * GB, MemAvailable: host.availableBytes ?? 24 * GB, SwapTotal: host.swapTotalBytes ?? 8 * GB, SwapFree: host.swapFreeBytes ?? 8 * GB };
  return Object.entries(figures).map(([name, bytes]) => `${name}: ${Math.round(bytes / 1024)} kB\n`).join("");
}

/** The text of the file at `path` on `host`: of its run's scope, or of the one process in it. */
function fileOf(host: LoneHost, path: string): string {
  const files: Record<string, string> = {
    "memory.current": `${Math.round(host.run?.bytes ?? 0)}\n`,
    "memory.stat": "anon 1\n",
    "cpu.pressure": "some avg10=40 avg60=0 avg300=0 total=0\n",
    "cgroup.procs": "101\n",
    status: `State:\tR (running)\nCpus_allowed_list:\t${host.run?.isPinned === true ? "0-3" : "0-15"}\n`,
  };
  return files[path.slice(path.lastIndexOf("/") + 1)] ?? "";
}
