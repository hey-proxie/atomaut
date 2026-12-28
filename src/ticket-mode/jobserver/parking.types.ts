/** A parked lease, as `atomaut budget` lists it: its name and the cores it gave back. */
export type ParkedWords = Readonly<{ name: string; jobs: number }>;
