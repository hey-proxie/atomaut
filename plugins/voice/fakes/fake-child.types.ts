/** What a fake player was given to play: the path of its file, the file's mode, and what the file held as it started. */
export type Played = Readonly<{ path: string; mode: number; bytes: string }>;

/** Forgets a fake program by its pid, once it has ended. */
export type ForgetPid = (pid: number) => void;
