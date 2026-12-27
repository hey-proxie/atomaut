/** A held slot as it is read once a minute: its holder, when it took the slot (ms), and the CPU ticks of the holder's tree. */
export type SlotReading = Readonly<{ slot: number; pid: number; since: number; ticks: number }>;

/** What the slot folder says now: how many slots there are, the held ones, and how many runs wait. */
export type SlotsReading = Readonly<{ slots: number; holders: readonly SlotReading[]; waits: number }>;

/** A reading and when it was taken (ms), which the next one is compared with. */
export type Look = Readonly<{ at: number; holders: readonly SlotReading[] }>;

/** When a reading of the slots was taken (ms), and the look before it, if any. */
export type ReadingTime = Readonly<{ at: number; last: Look | undefined }>;
