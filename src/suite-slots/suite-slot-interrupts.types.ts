/** What is done with a signal that arrives while a command runs. */
export type OnSignal = (signal: NodeJS.Signals) => void;

/** Stops handing signals to the command that was given them. */
export type StopHanding = () => void;
