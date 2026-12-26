/** The shape of one unified diff the fixture writes: the line where its hunk starts, the blob index, and the lines it adds. */
export interface DiffShape { hunkStart: number; index: string; added: string[] }
