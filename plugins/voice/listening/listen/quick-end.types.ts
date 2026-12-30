import type { ListenOptions } from "../../../../src/messaging/providers/provider-contract.types.ts";
import type { ListenerPorts } from "../listen.types.ts";
import type { Segment } from "../utterance.types.ts";
import type { Vad } from "../vad.ts";

/** Whether the listener is awake. */
export type IsAwake = () => boolean;

/** Takes an utterance the quick end ended, with `text`, its transcript when one was made. */
export type HeardEnd = (segment: Segment, text: string | undefined) => void;

/** What the quick end is made of: the ports, the detector, the listener's stop signal, whether it is awake, and where an ended utterance goes. */
export type QuickEndParts = Readonly<{ ports: ListenerPorts; vad: Vad; signal: ListenOptions["signal"]; isAwake: IsAwake; heard: HeardEnd }>;
