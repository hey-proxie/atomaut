/** A host with a project: its host file, and the checkout its primary project sits in. */
export type ProjectHost = { hostPath: string; checkout: string };

/** A read of a config that gives its value, or throws. */
export type ConfigRead = () => unknown;

/** A step that gives its value now, or once it has been waited for. */
export type PossiblyAsync<T> = () => T | Promise<T>;
