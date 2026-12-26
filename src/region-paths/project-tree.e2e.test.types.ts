/** A read asked while the process stands in one folder, answering what it finds there. */
export type FolderRead<Answer> = () => Answer;
