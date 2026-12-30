export const firstLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0];
