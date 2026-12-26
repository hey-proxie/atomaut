// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the state is pure
/** HEY-143: the host is calm, busy or under pressure by the plan's marks, and leaves pressure only after three quiet samples */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import type { HostSample } from "./sample.types.ts";
import { GB, hostSample, stall } from "./samples.test.support.ts";
import { heldLoad, pressureState } from "./state.ts";
import type { PressureState } from "./state.types.ts";
import type { PressureCase } from "./state.types.ts";

const psi = (over: Partial<HostSample["psi"]>): Partial<HostSample> => ({ psi: { memory: stall(), cpu: stall(), io: stall(), ...over } });

const MEMORY_12_STALLED = hostSample(psi({ memory: stall(12) }));
const MEMORY_STALLED = hostSample(psi({ memory: stall(15) }));
const MEMORY_AND_DISK_STALLED = hostSample(psi({ memory: stall(15), io: stall(40, 25) }));
const LITTLE_MEMORY_DISK_STALLED = hostSample({ ...psi({ io: stall(40, 25) }), availableBytes: 1.5 * GB });

testEach("HEY-143: the state of one sample", [
  { name: "a quiet host is calm", over: {}, state: "calm" },
  { name: "memory some 2 is busy", over: psi({ memory: stall(2) }), state: "busy" },
  { name: "memory some just under 2 is calm", over: psi({ memory: stall(1.99) }), state: "calm" },
  { name: "cpu some 40 is busy", over: psi({ cpu: stall(40) }), state: "busy" },
  { name: "io some 20 is busy", over: psi({ io: stall(20) }), state: "busy" },
  { name: "load past the cores is busy", over: { load: 16.5 }, state: "busy" },
  { name: "load at the cores is calm", over: { load: 16 }, state: "calm" },
  { name: "swap left full with nothing stalling is calm, so a frozen run can thaw and a budget is whole", over: { swapFreeBytes: 0 }, state: "calm" },
  { name: "memory some 10 is pressure", over: psi({ memory: stall(10) }), state: "pressure" },
  { name: "memory full 2 is pressure", over: psi({ memory: stall(0, 2) }), state: "pressure" },
  { name: "io full 10 is pressure", over: psi({ io: stall(0, 10) }), state: "pressure" },
  { name: "under 5% of memory available is pressure", over: { availableBytes: 1.5 * GB }, state: "pressure" },
], ({ over, state }) => {
  assert.equal(pressureState(hostSample(over), null).state, state);
});

test("HEY-143: the reason names what was crossed", () => {
  assert.equal(pressureState(MEMORY_12_STALLED, null).why, "memory some 12.0%");
  assert.equal(pressureState(hostSample({ load: 20 }), null).why, "load 20.0 past 16 cores");
});

test("HEY-143: leaving pressure takes three samples in a row under its marks, and a new stall starts the count again", () => {
  const pressed = hostSample(psi({ memory: stall(15) }));
  const quiet = hostSample();
  const looks = [pressed, quiet, quiet, pressed, quiet, quiet, quiet];
  const states: PressureState[] = [];
  for (const look of looks) states.push(pressureState(look, states.at(-1) ?? null));
  assert.deepEqual(states.map(({ state }) => state), ["pressure", "pressure", "pressure", "pressure", "pressure", "pressure", "calm"]);
  assert.equal(states[1]!.why, "pressure is easing, 1 of 3 quiet samples");
});

test("HEY-143: busy is left at once", () => {
  const busy = pressureState(hostSample({ load: 20 }), null);
  assert.equal(pressureState(hostSample(), busy).state, "calm");
});

/** A host whose disk and CPU stall and whose load is past its cores. */
const STALLED = hostSample({ ...psi({ io: stall(40, 25), cpu: stall(60) }), load: 20 });
const DISK_STALLED = hostSample({ ...psi({ io: stall(40, 25) }), load: 20 });
const CPU_STALLED = hostSample({ ...psi({ cpu: stall(60) }), load: 20 });

testEach("HEY-274: what the board causes itself reaches no mark, and what anything else causes still does", [
  { name: "its own disk stall is calm, with the load it makes", sample: DISK_STALLED, own: ["io"], state: "calm", setAside: ["io", "load"] },
  { name: "a disk stall it does not cause is pressure", sample: DISK_STALLED, own: [], state: "pressure", setAside: undefined },
  { name: "a disk stall is pressure when the board causes the CPU's alone", sample: STALLED, own: ["cpu"], state: "pressure", setAside: ["cpu"] },
  { name: "its own disk stall leaves another's CPU stall, and the load, which may be that one's", sample: STALLED, own: ["io"], state: "busy", setAside: ["io"] },
  { name: "its own CPU stall is calm, with the load it makes", sample: CPU_STALLED, own: ["cpu"], state: "calm", setAside: ["cpu", "load"] },
  { name: "both its own is calm", sample: STALLED, own: ["io", "cpu"], state: "calm", setAside: ["io", "cpu", "load"] },
  { name: "memory pressure holds, whoever writes the most", sample: MEMORY_AND_DISK_STALLED, own: ["io"], state: "pressure", setAside: ["io"] },
  { name: "little memory holds, whoever writes the most", sample: LITTLE_MEMORY_DISK_STALLED, own: ["io"], state: "pressure", setAside: ["io"] },
  { name: "a load with no stall behind it is not taken for the board's", sample: hostSample({ load: 20 }), own: ["io", "cpu"], state: "busy", setAside: undefined },
] satisfies PressureCase[], ({ sample, own, state, setAside }) => {
  const judged = pressureState(sample, null, own);
  assert.deepEqual([judged.state, judged.setAside], [state, setAside]);
});

testEach("HEY-274: pressure ends at once when all that pressed is found to be the board's, and eases as ever when anything else pressed", [
  { name: "the disk, then found to be the board's", before: [DISK_STALLED], state: "calm" },
  { name: "the disk, easing, then stalled by the board", before: [DISK_STALLED, hostSample()], state: "calm" },
  { name: "memory", before: [MEMORY_STALLED], state: "pressure" },
  { name: "memory still available, with nothing stalling", before: [hostSample({ availableBytes: GB })], state: "pressure" },
  { name: "memory and the disk", before: [MEMORY_AND_DISK_STALLED], state: "pressure" },
], ({ before, state }) => {
  let pressed: PressureState | null = null;
  for (const look of before) pressed = pressureState(look, pressed);
  assert.equal(pressed?.state, "pressure");
  assert.equal(pressureState(DISK_STALLED, pressed, ["io"]).state, state);
});

test("HEY-274: the load the board made is set aside until it is back under the cores, or something else stalls", () => {
  const own = pressureState(DISK_STALLED, null, ["io"]);
  const falling = pressureState(hostSample({ load: 18 }), own);
  assert.deepEqual([falling.state, falling.setAside], ["calm", ["load"]]);
  assert.equal(pressureState(CPU_STALLED, falling).setAside, undefined);
  const under = pressureState(hostSample({ load: 16 }), falling);
  assert.equal(pressureState(hostSample({ load: 18 }), under).state, "busy");
});

test("HEY-274: the reason names what was set aside", () => {
  assert.equal(pressureState(DISK_STALLED, null, ["io"]).why, "nothing is stalling; set aside as the board's own: io full 25.0%, io some 40.0%, load 20.0 past 16 cores");
});

test("HEY-274: starts are held by the load, but for one that was set aside as the board's own", () => {
  const reading = { load: 20, cores: 16 };
  assert.deepEqual(heldLoad(reading, pressureState(DISK_STALLED, null, ["io"])), { load: 16, cores: 16 });
  assert.deepEqual(heldLoad(reading, pressureState(STALLED, null, ["io"])), reading);
  assert.deepEqual(heldLoad(reading, null), reading);
  assert.deepEqual(heldLoad({ load: 3, cores: 16 }, pressureState(DISK_STALLED, null, ["io"])), { load: 3, cores: 16 });
});
