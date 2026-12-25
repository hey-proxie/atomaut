/** What one run of the create check returned and sent. */
export interface Drive { code: number; sent: string[][]; acceptance: number; asked: [string, string][]; out: string; err: string }

/** The inputs of one run of the create check: the region, the branch head, the arguments, whether the code host is wired, and the git reader. */
export type DriveOptions = {
  region: string[]; head?: string | null | Error; rest?: string[]; wired?: boolean; git?: (arguments_: string[]) => string;
};
