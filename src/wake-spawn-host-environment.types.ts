/** The work run while a host variable is set. */
export type HostVariableBody<T> = () => T;

/** Puts the host variable back as it was. */
export type HostVariableRestore = () => void;
