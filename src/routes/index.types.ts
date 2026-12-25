/** An error that may carry a Node error code, such as `ENOENT`: the codes the folder's readers test for. */
export type ErrorWithCode = { code?: string };

/** A diagnostic line writer: the folder's one shape for the `diagnostic` dependency. */
export type Diagnostic = (line: string) => void;
