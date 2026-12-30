/**
 * What the checks of a `spec` block share: one finding, the two questions asked of a parsed value, and the `repo:` prefix of a path.
 */
import type { SpecMap, SpecValue } from "./spec-block-parser.types.ts";
import type { Finding, Rule } from "./spec-findings.types.ts";

export const finding = (field: string, rule: Rule, message: string): Finding => ({ field, rule, message });

export const isMap = (value: SpecValue | undefined): value is SpecMap => typeof value === "object" && value !== null && !Array.isArray(value);
export const isBlank = (value: SpecValue | undefined): boolean => value === undefined || value === null || (typeof value === "string" && value.trim() === "")
  || (Array.isArray(value) && value.length === 0);

export const REPO_PREFIX = /^([A-Za-z0-9_.-]+):(?!\/)/;
