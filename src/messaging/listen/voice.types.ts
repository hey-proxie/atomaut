/** An error a refused call throws: it carries `refusal` set to true. */
export type RefusalError = Error & { refusal?: boolean };

/** Runs the listener to its exit code. */
export type RunListener = () => Promise<number>;

/** Puts back the PATH the installation changed. */
export type RestorePath = () => void;
