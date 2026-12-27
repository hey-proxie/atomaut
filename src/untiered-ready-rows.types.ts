

/** An open `ready` issue as `gh issue list --json number,title,body,labels,comments` returns it. */
export type ReadyRow = { number: number, title?: string, body: string | null, labels?: ({ name?: string } | string)[], comments?: ({ body?: string } | string)[] };

/** The body of one entry of a row's comments, or a bare string. */
export type EntryBody = { body?: string };
