/** The two real folders of a release: the `releases` folder under the plugin, and the one its `bin` link names. */
export type ReleaseLocation = Readonly<{ releases: string; directory: string }>;
