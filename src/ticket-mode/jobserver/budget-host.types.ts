/** A callback that receives how a command ended, as its exit code. */
export type ExitCallback = (code: number) => void;

/** A callback that stops forwarding the signals of this process to a child. */
export type StopForwarding = () => void;

/** A callback that forwards one signal of this process to a child. */
export type SignalForward = (signal: NodeJS.Signals) => void;
