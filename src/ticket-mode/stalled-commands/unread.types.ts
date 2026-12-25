/** How one made-up process reads: under `ppid`, in `state`, with the file named by `fails` answering that error code. A `busy` one uses more CPU at every reading. */
export type Planted = Readonly<{ ppid: number; state?: string; fails?: Readonly<{ file: string; code: string }>; busy?: boolean }>;
