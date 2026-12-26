/** A verdict door run a test recorded: the verdict file it posted, its arguments and its environment. */
export type DoorRecord = { file: string; args: string[]; env: Record<string, string> };
