/** What a key does to a list. */
export type KeyAction = "cancel" | "submit" | "up" | "down" | "toggle" | "erase" | { typed: string } | null;
