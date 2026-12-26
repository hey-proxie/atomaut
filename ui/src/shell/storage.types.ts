/** What reading a JSON value back says: nothing is kept under the name, the value kept, or why it could not be read (the browser refused, or what is kept is not JSON). */
export type Recalled = Readonly<{ kind: "absent" }> | Readonly<{ kind: "kept"; value: unknown }> | Readonly<{ kind: "unreadable"; reason: string }>;
