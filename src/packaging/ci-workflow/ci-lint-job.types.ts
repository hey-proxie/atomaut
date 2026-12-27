export interface Step { name?: string; id?: string; "continue-on-error"?: boolean; if?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, string> }

export interface Job { if?: string; "continue-on-error"?: boolean; needs?: string[] | string; env?: Record<string, string>; steps?: Step[] }

export interface Workflow { on: Record<string, unknown>; jobs: Record<string, Job> }

export interface Pins { scripts?: Record<string, string>; devDependencies?: Record<string, string> }

export interface Lock { importers: Record<string, { devDependencies?: Record<string, { specifier: string; version: string }> }> }

/** The manifest and the lockfile after a Dependabot update moved every published lint tool one patch. */
export interface BumpedTools { pins: Pins; lock: Lock }
