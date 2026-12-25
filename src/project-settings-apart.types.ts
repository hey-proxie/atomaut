/** A reading made while `$ATOMAUT_HOST` names a host file: it is called once and its result is returned. */
export type HostRead<T> = () => T;
