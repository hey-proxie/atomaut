/** The synchronous entry of a script, which the stand-in runs in this process. Its return value is not used. */
export type ScriptEntry = () => unknown;

/** What a program wrote to its standard output and standard error, as the stand-in collects it. */
export type Streams = { stdout: string; stderr: string };

/** Puts back what the stand-in replaced: `process.argv`, `process.exit`, the streams and the console writers. */
export type Restore = () => void;
