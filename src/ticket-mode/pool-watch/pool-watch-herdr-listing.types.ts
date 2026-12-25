/** A step that runs and is awaited. */
export type StepRun = () => Promise<void>;

/** A step that puts a replaced value back. */
export type RestoreStep = () => void;
