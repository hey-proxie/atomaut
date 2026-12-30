/** HEY-451: a run confined to its own cores cannot stop every start by its load, and a full host still does. The figures are those recorded on 2026-12-26. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { socketStateDirectory } from "../jobserver/desk.test.support.ts";
import { Jobserver } from "../jobserver/service.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { choice, ticket } from "../queue/queue-fixture.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import type { Clock, Recorded } from "./confined-load.types.ts";
import type { SampleSeams } from "./sample.types.ts";
import { heldLoad } from "./state.ts";

const CORES = 16;
const RUN = "agent-org-run-A11_1011";
const SCOPE = `/slice/${RUN}-1.scope`;
const OTHER = "/slice/agent-org-run-HEY_2-1.scope";
const PIDS = Array.from({ length: 50 }, (_, index) => 100 + index);

/** The state of a jobserver after two looks at the `recorded` host, and the tickets that start on a queue with one ready. */
async function startsOn(recorded: Recorded) {
  const clock = { at: 5000 };
  const jobserver = new Jobserver({ stateDir: socketStateDirectory(), keys: () => ({ queue: emptyQueue(1), clones: [], plans: false }), log: () => {}, seams: seams(recorded, clock) });
  await jobserver.tick();
  clock.at += 5000;
  await jobserver.tick();
  const { state, sample } = jobserver.hostView();
  assert.ok(!("unavailable" in sample));
  const reading = heldLoad({ load: recorded.load, cores: CORES }, state, sample.inUse);
  const queue = resumeQueue(enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 }));
  return { state: present(state, "the hold state of the held load").state, why: present(state, "the hold state of the held load").why, starts: nextStarts(queue, reading).map((entry) => entry.ticket.key) };
}

/** The reads of the `recorded` host at the time `clock` has reached: its processors spent the share it names of the time between one look and the next. */
function seams(recorded: Recorded, clock: Clock): SampleSeams {
  const stat = (): string => {
    const busy = Math.round(recorded.inUse * clock.at);
    return `cpu  ${busy} 0 0 ${clock.at - busy} 0 0 0 0 0 0\nprocs_running 54\n`;
  };
  return {
    meminfo: async () => "MemTotal: 32000000 kB\nMemAvailable: 24000000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n",
    sliceDir: async () => "/slice",
    list: async () => [SCOPE, ...(recorded.other === undefined ? [] : [OTHER])].map((path) => path.slice("/slice/".length)),
    read: async (path) => fileOf(path, recorded),
    children: async () => [],
    pressure: async (resource) => psi(resource === "cpu" ? 40.1 : 0),
    processorStat: async () => stat(),
    load: () => recorded.load, cores: () => CORES, freeBytes: () => 1000, now: () => clock.at,
  };
}

/** What the cgroup file or process status at `path` says of the `recorded` host. */
function fileOf(path: string, recorded: Recorded): string {
  const { pinned = true, quota = false, other = 0 } = recorded;
  if (path.startsWith("/proc/")) return `Name:\tsh\nState:\tR (running)\nCpus_allowed_list:\t${pinned ? "0-1" : "0-15"}\n`;
  if (path.endsWith("memory.current")) return "1000000\n";
  if (path.endsWith("memory.stat")) return "anon 1\n";
  if (path.endsWith("cpu.max")) return quota && path.startsWith(SCOPE) ? "200000 100000\n" : "max 100000\n";
  if (path.endsWith("cpu.pressure")) return psi(path.startsWith(SCOPE) ? 99 : other);
  if (path === `${SCOPE}/cgroup.procs`) return `${PIDS.join("\n")}\n`;
  return "";
}

/** The `cpu some` line of a pressure file that says `some`. */
const psi = (some: number): string => `some avg10=${some} avg60=0.00 avg300=0.00 total=0\n`;

test("HEY-451: load 53 with 70% of the processors idle, made by one run pinned to 2 CPUs, starts a ticket on a calm host", async () => {
  assert.deepEqual(await startsOn({ load: 53.1, inUse: 0.3 }), { state: "calm", why: "nothing is stalling", starts: ["A"] });
});

test("HEY-451: load 41 with the processors 85% in use starts nothing, and the host is busy by both figures", async () => {
  const { state, why, starts } = await startsOn({ load: 41, inUse: 0.85, pinned: false });
  assert.deepEqual([state, starts], ["busy", []]);
  assert.match(why, /load 41\.0 past 16 cores with 85% of the processors in use/);
});

test("HEY-451: a full host is not explained away by the one run that is pinned", async () => {
  const { why, starts } = await startsOn({ load: 41, inUse: 0.85 });
  assert.match(why, /cpu some 40\.1%/);
  assert.deepEqual(starts, []);
});

test("HEY-451: the same loops, not pinned, hold no start on an idle host, but their cpu some counts", async () => {
  const { state, why, starts } = await startsOn({ load: 53.1, inUse: 0.3, pinned: false });
  assert.deepEqual([state, why, starts], ["busy", "cpu some 40.1%", ["A"]]);
});

test("HEY-451: a run that is not held and waits 45% of the time keeps the host busy beside the pinned one", async () => {
  const { state, why } = await startsOn({ load: 53.1, inUse: 0.3, other: 45 });
  assert.deepEqual([state, why], ["busy", "cpu some 40.1%"]);
});

test("HEY-451: a quota in cpu.max holds a run as its pins do", async () => {
  const { state } = await startsOn({ load: 53.1, inUse: 0.3, pinned: false, quota: true });
  assert.equal(state, "calm");
});
