/** What one run of the host check printed and left: its exit status, stdout, stderr and the HOME it ran under. */
export type Run = { status: number | null; stdout: string; stderr: string; home: string };
