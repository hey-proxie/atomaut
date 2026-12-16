// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the state is pure
/** HEY-143: the host is calm, busy or under pressure by the plan's marks, and leaves pressure only after three quiet samples */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import type { HostSample } from "./sample.ts";
import { GB, hostSample, stall } from "./samples.test.support.ts";
import { type PressureState, pressureState } from "./state.ts";

const psi = (over: Partial<HostSample["psi"]>): Partial<HostSample> => ({ psi: { memory: stall(), cpu: stall(), io: stall(), ...over } });

testEach("HEY-143: the state of one sample", [
  { name: "a quiet host is calm", over: {}, state: "calm" },
  { name: "memory some 2 is busy", over: psi({ memory: stall(2) }), state: "busy" },
  { name: "memory some just under 2 is calm", over: psi({ memory: stall(1.99) }), state: "calm" },
  { name: "cpu some 40 is busy", over: psi({ cpu: stall(40) }), state: "busy" },
  { name: "io some 20 is busy", over: psi({ io: stall(20) }), state: "busy" },
  { name: "load past the cores is busy", over: { load: 16.5 }, state: "busy" },
  { name: "load at the cores is calm", over: { load: 16 }, state: "calm" },
  { name: "more than half of swap used is busy", over: { swapFreeBytes: 3 * GB }, state: "busy" },
  { name: "a host with no swap is calm", over: { swapTotalBytes: 0, swapFreeBytes: 0 }, state: "calm" },
  { name: "memory some 10 is pressure", over: psi({ memory: stall(10) }), state: "pressure" },
  { name: "memory full 2 is pressure", over: psi({ memory: stall(0, 2) }), state: "pressure" },
  { name: "io full 10 is pressure", over: psi({ io: stall(0, 10) }), state: "pressure" },
  { name: "under 5% of memory available is pressure", over: { availableBytes: 1.5 * GB }, state: "pressure" },
], ({ over, state }) => {
  assert.equal(pressureState(hostSample(over), null).state, state);
});

test("HEY-143: the reason names what was crossed", () => {
  assert.equal(pressureState(hostSample(psi({ memory: stall(12) })), null).why, "memory some 12.0%");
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
