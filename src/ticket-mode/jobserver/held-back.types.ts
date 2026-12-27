/** A lease that its CPU quota holds back: its name, its holder, and the cores it is held to. */
export type HeldBack = Readonly<{ name: string; unit: string | null; service?: string; cores: number }>;
