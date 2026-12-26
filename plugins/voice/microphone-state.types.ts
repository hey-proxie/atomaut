/** What the running listener last recorded about its microphone: whether it hears, the program the grant belongs to, its pid, and when. */
export type MicrophoneState = Readonly<{ state: "silent" | "hearing"; binary: string; pid: number; at: string }>;

/** Reads the text of the file at `path`, and throws for a file that is not there. */
export type ReadTextFile = (path: string) => string;
