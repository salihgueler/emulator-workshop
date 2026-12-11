// Small types the terminal's commands share: the folder's files as a map, the text
// codecs, and the error a command raises for a bad argument.

export class ArgError extends Error {}

/** The terminal's files: the lab's sample data, plus anything written with `>` or an outfile. */
export type FileSystem = Map<string, Uint8Array>;

export const textEncoder = new TextEncoder();
export const textDecoder = new TextDecoder();
