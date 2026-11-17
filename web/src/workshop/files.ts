// The files each workshop starts with in the terminal's folder, bundled as text.
// The map is the terminal's whole folder: `> file`, `aws s3 cp` and outfiles add to it.
import { textEncoder, type FileSystem } from "./cli/coerce.ts";
import type { Workshop } from "./model.ts";

const SOURCES = import.meta.glob(["./data/*.json", "./data/lambda-cli/*", "./design-patterns/files/**/*"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

export function workshopFiles(workshop: Workshop): FileSystem {
  const files: FileSystem = new Map();
  for (const [name, path] of workshop.files) {
    const text = SOURCES[`./${path}`];
    if (text === undefined) throw new Error(`${workshop.id}: bundled file ${path} is missing`);
    files.set(name, textEncoder.encode(text));
  }
  return files;
}
