/** What ending the cut-off sandboxes reads and does: the runs' slice's cgroup directory, a file's text, the kill of a process, and where it says what it did. */
export type CutOffSeams = Readonly<{
  sliceDir: () => Promise<string | null>;
  read: (path: string) => Promise<string>;
  kill: (pid: number) => void;
  log: (line: string) => void;
}>;

/** A read of the host, which may reject. */
export type Reading<T> = () => Promise<T>;
