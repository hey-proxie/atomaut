/** Options of a tool result: whether it belongs to a subagent's thread. */
export type ResultOptions = { sidechain?: boolean };

/** One message's fields, as `message` takes them. */
export type Spec = { id: string; read: number; tools?: string[]; commands?: string[]; output?: number; sidechain?: boolean; blocks?: number };
