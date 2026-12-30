/** Where the launcher and the host file are pointed: the checkout that is left, the entry to name instead, the bin directory and the host file's path. */
export type CheckoutSeams = Readonly<{ oldRoot: string; entry: string; binDir: string; hostPath: string }>;

/** A file to rewrite: its path, the checkout path it names, the path to name instead, and the mode it is written with, given its path. */
export type FileRewrite = Readonly<{ path: string; oldRoot: string; entry: string; modeOf: (path: string) => number }>;
