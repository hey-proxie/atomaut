/** The name a job is known by, as the queue reads it. */
export type NameOfJob<Job> = (job: Job) => string;
