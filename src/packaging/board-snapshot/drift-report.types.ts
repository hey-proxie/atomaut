/** A step the test runs: code whose stderr is captured or whose effect is checked. */
export type Step = () => void;

/** Puts a stderr output back the way it was. */
export type Restore = () => void;

/** Receives each chunk written to stderr while it is redirected. */
export type ChunkListener = (chunk: string) => void;
