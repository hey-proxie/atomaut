/** One followed pull request as `follow_pr` lists it: its address, since when (ms), its head (null before the first look), and how it stands. */
export type FollowedLine = Readonly<{ url: string; since: number; head: string | null; state: string }>;
