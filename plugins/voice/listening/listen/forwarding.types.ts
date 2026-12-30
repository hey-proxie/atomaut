import type { ListenOptions } from "../../../../src/messaging/providers/provider-contract.types.ts";
import type { LogSink } from "../../index.types.ts";
import type { Lanes, ListenerPorts } from "../listen.types.ts";

/** What an utterance is forwarded with: the listener's options, its ports, its lanes and its log. */
export type ForwardContext = Readonly<{ options: ListenOptions; ports: ListenerPorts; lanes: Lanes; log: LogSink }>;
