// @ts-check
import type { ScopeSample, ServiceSample } from "../sample.types.ts";

/** One case of the figure: the host's `cpu some`, its scopes and services, and what is left of the waiting. */
export type Case = readonly [name: string, host: number, scopes: readonly ScopeSample[], services: readonly ServiceSample[], left: number];
