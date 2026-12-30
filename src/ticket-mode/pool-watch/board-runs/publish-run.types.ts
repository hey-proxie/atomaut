import type { RunPlace } from "../../pool/pool-paths.types.ts";
import type { PublishRun } from "../../queue/queue-entries-and-outcomes.ts";

/** The publish run's ending: the run as the queue holds it, where its files live, and its status. */
export type PublishEnd = { publish: PublishRun; place: RunPlace; seen: string; quick: boolean };

/** The status of the publish run as a look read it, and whether the look was quick. */
export type PublishMissedRead = Readonly<{ seen: string | undefined; quick: boolean }>;

/** The status of the publish run and whether it was seen working. */
export type PublishSeams = { seen: string, sawWorking: boolean };

/** What takes back a record made before a step that did not happen. */
export type TakeBack = () => void;
