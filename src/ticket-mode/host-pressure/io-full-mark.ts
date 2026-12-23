// @ts-check
/**
 * The share of the last 10 seconds, in percent, with every task stalled on I/O, from which the host's disk counts as pressed (HEY-159). On its own and importing nothing, so that a program
 * which must reach no `gh` call can hold itself to it (HEY-320).
 * @module
 */
export const IO_FULL_MARK = 10;
