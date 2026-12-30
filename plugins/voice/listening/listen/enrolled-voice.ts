import type { ListenerPorts } from "../listen.types.ts";
import type { Segment } from "../utterance.types.ts";

/** Whether `segment` is the enrolled person's voice; any voice is, with no voiceprint on, when there is no `isEnrolledVoice`. */
export function isEnrolled({ isEnrolledVoice }: Pick<ListenerPorts, "isEnrolledVoice">, segment: Segment | null): boolean {
  return isEnrolledVoice === undefined || (segment !== null && isEnrolledVoice(segment.samples));
}
