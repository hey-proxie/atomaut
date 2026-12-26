// @ts-check
/** The shapes of a credential, hidden in whatever is kept or shown of a job's log. */
import type { LeakPattern } from "../pane-screen/pane-redact.types.ts";

export const TOKEN_PATTERNS: readonly LeakPattern[] = [
  { name: "private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/ },
  { name: "token", pattern: /\b(?:gh[pousr]_|github_pat_|glpat-|npm_|lin_api_|xox[abprs]-|sk-)[A-Za-z0-9_-]{16,}/ },
  { name: "token", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}|\b\d{8,10}:[A-Za-z0-9_-]{35}\b/ },
  { name: "token", pattern: /\beyJ[\w-]+\.[\w-]+\.[\w-]+/ },
  { name: "token", pattern: /\b(?:Bearer|Basic|token) +[A-Za-z0-9._~+/=-]{12,}/ },
  { name: "secret", pattern: /(?<=(?:token|secret|password|passwd|api[_-]?key|authorization)["']?\s*[=:]\s*["']?)[^\s"',;[]{6,}/i },
  { name: "credential in a URL", pattern: /(?<=:\/\/)[^\s/@:]*:[^\s/@]+(?=@)/ },
];
