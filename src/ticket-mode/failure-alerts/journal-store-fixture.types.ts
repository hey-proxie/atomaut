/** One line the stand-in store holds. */
export type StoredLine = Readonly<{ at: number; host: string; unit: string; text: string }>;

export type StandInStore = Readonly<{ url: string; queries: URLSearchParams[]; lines: StoredLine[]; close: () => void }>;
