/** The fields one transcript line is written from: who said it, the text, the time and any extra fields. */
export type SayOptions = { role: "assistant" | "user"; text: string; at: number; extra?: object };
