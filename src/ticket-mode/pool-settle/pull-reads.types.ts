/** Whether a pull request's head at a URL has a property, such as an approval carried to it. */
export type HeadTest = (url: string, head: string) => boolean;
