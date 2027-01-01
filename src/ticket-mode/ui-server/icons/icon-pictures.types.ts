/** One picture the web app manifest names. */
export type ManifestIcon = { src: string; sizes: string; purpose: string };

/** What the board reads of its web app manifest. */
export type Manifest = { name: string; short_name: string; start_url: string; display: string; icons: ManifestIcon[] };
