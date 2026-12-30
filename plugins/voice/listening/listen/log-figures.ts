export const MS_PER_SECOND = 1000;

/** `ms` as the log says a length: seconds, to one decimal. */
export const secondsOf = (ms: number): string => (ms / MS_PER_SECOND).toFixed(1);
/** `database` as the log says a level: whole dBFS. */
export const wholeDatabase = (database: number): number => Math.round(database);
