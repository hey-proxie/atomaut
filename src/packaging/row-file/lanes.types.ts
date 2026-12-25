/** One filing's lanes as the check reads them: what the filing said, its exit code, the lanes that reached gh and the lanes it derives. */
export type DerivedFiling = { said: string; code: number; applied: string[]; derived: string[] };
