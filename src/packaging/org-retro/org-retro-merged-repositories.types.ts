/** The options of a report's inputs: the merged reads by repository, and any extra report fields. */
export interface ReportInputsOptions {
  table?: Record<string, any[] | null>;
  extra?: object;
}
