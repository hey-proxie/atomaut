import type { ChildProcess } from "node:child_process";

/** One delivery the steady sender sent: its id, and the status its answer gives, or the error code it failed with. */
export type SentDelivery = { id: string; status: Promise<number | string>; };

/** The condition a wait polls until it holds. */
export type WaitCondition = () => boolean;

/** The receiver under test: the port it listens on, the text its processes wrote, and the holder process that starts them. */
export type ReceiverUnderTest = { port: number; output: string; holder?: ChildProcess; };
