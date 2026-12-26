/** A listening socket of `/proc/net`: the user that owns it, and its inode, which names the process that holds it. */
export type Socket = Readonly<{ uid: number; inode: string }>;
