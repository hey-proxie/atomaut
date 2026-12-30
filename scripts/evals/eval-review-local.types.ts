/** The folder of the ticket, its record file and the base branch, as the eval's stand-in names them: the base is null when the worker gave none. */
export type ReviewArguments = { ticketDirectory: string; record: string; base: string | null };
