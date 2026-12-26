/** Where the reading stands: whether each open level is a double-quoted string, and the heredocs whose bodies the next line starts. */
export type Reading = { quoted: boolean[]; heredocs: string[] };
