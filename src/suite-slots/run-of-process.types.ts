/** A run as its label and its cgroup name it: the label it is recorded as, and its unit (null where no cgroup says), read under `procDirectory`. */
export type RunIdentity = Readonly<{ label: string; unit: string | null; procDirectory?: string }>;
