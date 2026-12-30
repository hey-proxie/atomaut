// @ts-check
/**
 * One sample for a caller that looks at the host only once (HEY-605), such as a process of its own that ends once it has said what it saw.
 *
 * IT READS THE PROCESSORS TWICE. The share of them in use is the time between two readings of `/proc/stat` (`processor-use.ts`), and without it `pressureState` judges the raw load and `cpu some`, so a run held to
 * its own cores reads as a busy host (HEY-451). The board keeps looking and has the share; this caller waits {@link LONE_GAP_MS} and reads that one file again. Only that file: what is held, its `cpu some` and the
 * load are the first look's.
 *
 * THE WAIT IS PAID ONLY WHEN THE LOAD IS PAST THE CORES OR `cpu some` IS AT ITS MARK: the share changes nothing else. A quiet host, one that cannot be read and one without `/proc/stat` answer at once.
 */
import { setTimeout as sleep } from "node:timers/promises";

import { isContended, processorsOf, takeSample } from "../sample.ts";
import type { HostSample, Sample, SampleSeams } from "../sample.types.ts";
import type { Pause } from "./lone-sample.types.ts";
import { processorWatch } from "./processor-use.ts";

/** The time between the two readings: about 3200 ticks on 16 cores, so the share is precise. */
export const LONE_GAP_MS = 2000;

/** The host as `seams` read it now, with the share of its processors in use over a `pause` when that can change its judgement. Never rejects, as `takeSample` does not. */
export async function takeLoneSample(seams: SampleSeams, pause: Pause = sleep): Promise<Sample> {
  const sample = await takeSample(seams);
  if ("unavailable" in sample || sample.processors === undefined || !isContended(sample, sample.psi.cpu.some.avg10)) return sample;
  await pause(LONE_GAP_MS);
  return withSecondReading(sample, seams);
}

/** `first` with the share of the processors in use from it to the reading `seams` make now, or as it is when that reading gives none. */
async function withSecondReading(first: HostSample, seams: SampleSeams): Promise<HostSample> {
  const stat = await processorsOf(seams);
  const watch = processorWatch();
  watch(first);
  const { inUse } = watch({ ...first, at: seams.now(), processors: stat?.ticks });
  return inUse === undefined ? first : { ...first, inUse };
}
