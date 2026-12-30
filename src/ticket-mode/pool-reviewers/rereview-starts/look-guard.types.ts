// @ts-check

/** A look made at a head, which is told whether it waited for the look before it. */
export type LookMaker<T> = (didWait: boolean) => Promise<T>;
