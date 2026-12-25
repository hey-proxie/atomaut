import type { Exposure } from "../contracts/exposure.ts";
export type ExposureOptions = Readonly<{ sandboxed?: boolean }>;

export type Subject = Readonly<{ exposure: Exposure; options: ExposureOptions }>;
