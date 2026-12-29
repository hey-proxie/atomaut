/** The options of a PDF edition: the output path given on the command line, if any, and whether it is released. */
export type PdfEditionOptions = { outFlag: string | undefined; release: boolean; };

/** An error whose message, when it has one, can be read off it. */
export type MessageCarrier = { message?: string };
