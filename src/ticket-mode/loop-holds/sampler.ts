// @ts-check
/** Node's own sampled CPU profile of the thread that asks for it. */
import { Session } from "node:inspector/promises";

import type { CpuProfile, Sampler } from "./loop-holds.types.ts";

/** How often the profile samples the thread, in µs. */
const SAMPLE_US = 10_000;

/** A sampler of this thread, through an inspector session of its own. */
export function inspectorSampler(): Sampler {
  const session = new Session();
  let isConnected = false;
  const connect = (): void => {
    if (!isConnected) session.connect();
    isConnected = true;
  };
  return { start: async () => { connect(); await startProfile(session); }, stop: () => stopProfile(session) };
}

/** All three are posted at once: a session of its own thread runs each of the `session` as it is posted, so the profile runs before the caller goes on, and a hold at start-up is sampled. */
async function startProfile(session: Session): Promise<void> {
  await Promise.all([session.post("Profiler.enable"), session.post("Profiler.setSamplingInterval", { interval: SAMPLE_US }), session.post("Profiler.start")]);
}

async function stopProfile(session: Session): Promise<CpuProfile> {
  const { profile } = await session.post("Profiler.stop");
  return profile as CpuProfile;
}
