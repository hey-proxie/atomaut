export interface Step { name?: string; uses?: string; run?: string; if?: string; with?: Record<string, unknown> }

export interface Job { if?: string; needs?: string[] | string; env?: Record<string, string>; steps?: Step[] }

export interface Workflow { jobs: Record<string, Job> }

export interface Pins { scripts?: Record<string, string>; files?: string[] }

/** The `package.json` of the root or of `ui/`, as far as the checks read it: whether it is private. */
export interface UiPackage { private?: boolean }

/** The root `pnpm-workspace.yaml`, as far as the checks read it: the packages it lists. */
export interface WorkspaceFile { packages?: unknown }

/** The values the standalone check reads beside the two files: the `packages` the workspace file lists. */
export interface WorkspaceOptions { workspacePackages: unknown }
