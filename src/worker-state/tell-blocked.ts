/**
 * Whether the seat is a worker's, by its label.
 * @param label the seat's label, as the roster names it
 */
export const isWorkerSession = (label: string): boolean => label.startsWith("worker-");
