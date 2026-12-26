/** A read that was made and failed, with why. A fact nobody asked for is left out instead, so the two are never one value. */
export type Unreadable = Readonly<{ unreadable: string }>;
