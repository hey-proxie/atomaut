export type Excerpt = Readonly<{ source: string; sha256: string; methods: Record<string, { params: string[]; result: string }>; results: Record<string, string[]> }>;
