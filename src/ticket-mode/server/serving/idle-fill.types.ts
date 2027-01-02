/** Types of `idle-fill.ts`. */

/** The host's 1-minute load and its cores. */
export type HostLoad = Readonly<{ load: number; cores: number }>;

export type ReadLoad = () => HostLoad;
