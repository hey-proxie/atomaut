/** What `atomaut budget run` told its command: the `jobs` to start, and, for a wide lease, the cores it `held` as it started; null for what it did not say. */
export type Told = Readonly<{ jobs: string | null; held: string | null }>;
