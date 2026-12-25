/** Where a run ran (A11-219): the name of the instance whose pool started it, and the machine's host name. Over an SSH connection the page reads the remote instance's own queue, so `instance` there is the remote's. */
export type RunWorker = Readonly<{ instance: string; host: string }>;
