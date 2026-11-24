// `zip` for the terminal: enough of Info-ZIP's command line for a Lambda deployment package.
// `zip [-r] [-q] [-j] archive.zip file|folder...` writes a deflate .zip into the working folder.
// The compressor is the platform's own (`CompressionStream("deflate-raw")`).

/** The files under `cwd`, by path relative to it, and a way to write one. */
export interface ZipFs {
  isFile(path: string): Promise<boolean>;
  isDir(path: string): Promise<boolean>;
  read(path: string): Promise<Uint8Array>;
  /** Every file below `dir`, as paths relative to the working folder. */
  filesUnder(dir: string): Promise<string[]>;
  write(path: string, bytes: Uint8Array): Promise<void>;
}

export interface ZipResult {
  output: string;
  status: number;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A .zip archive of `entries`, each deflated, in the order given. */
export async function zipArchive(entries: { name: string; bytes: Uint8Array }[]): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const { name, bytes } of entries) {
    const nameBytes = encoder.encode(name);
    const packed = await deflate(bytes);
    const crc = crc32(bytes);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 8, true); // deflate
    local.setUint32(14, crc, true);
    local.setUint32(18, packed.length, true);
    local.setUint32(22, bytes.length, true);
    local.setUint16(26, nameBytes.length, true);
    locals.push(new Uint8Array(local.buffer), nameBytes, packed);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 0x031e, true); // made by Unix, version 3.0
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(10, 8, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, packed.length, true);
    central.setUint32(24, bytes.length, true);
    central.setUint16(28, nameBytes.length, true);
    central.setUint32(38, (0o100644 << 16) >>> 0, true); // -rw-r--r--
    central.setUint32(42, offset, true);
    centrals.push(new Uint8Array(central.buffer), nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const centralSize = centrals.reduce((n, part) => n + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The entries of an existing .zip archive (stored or deflated), read from its central
 * directory. */
export async function readArchive(bytes: Uint8Array): Promise<{ name: string; bytes: Uint8Array }[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip archive");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const entries: { name: string; bytes: Uint8Array }[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("a broken zip central directory");
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(dataAt, dataAt + size);
    let content: Uint8Array;
    if (method === 0) content = data.slice();
    else if (method === 8) {
      const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      content = new Uint8Array(await new Response(stream).arrayBuffer());
    } else throw new Error(`zip method ${method} is not supported`);
    if (!name.endsWith("/")) entries.push({ name, bytes: content });
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}

/** Run `zip` with `args` against `fs`. As with Info-ZIP, an archive that already exists is
 * updated: the files named are added, replacing entries of the same name. */
export async function runZip(fs: ZipFs, args: string[]): Promise<ZipResult> {
  let recurse = false;
  let quiet = false;
  let junk = false;
  const names: string[] = [];
  for (const arg of args) {
    if (/^-[a-zA-Z]+$/.test(arg)) {
      for (const flag of arg.slice(1)) {
        if (flag === "r") recurse = true;
        else if (flag === "q") quiet = true;
        else if (flag === "j") junk = true;
        else if (!/[0-9]/.test(flag)) return { output: `zip: option -${flag} is not supported here (use -r, -q, -j)`, status: 16 };
      }
    } else names.push(arg.replace(/^\.\//, ""));
  }
  const [archive, ...inputs] = names;
  if (!archive || inputs.length === 0) return { output: "usage: zip [-r] [-q] [-j] archive.zip file|folder ...", status: 16 };
  const target = archive.endsWith(".zip") ? archive : `${archive}.zip`;
  let existing: { name: string; bytes: Uint8Array }[] = [];
  if (await fs.isFile(target)) {
    try {
      existing = await readArchive(await fs.read(target));
    } catch (error) {
      return { output: `zip error: ${target} is not a zip archive this zip can update (${error instanceof Error ? error.message : String(error)})`, status: 3 };
    }
  }
  const entries: { name: string; bytes: Uint8Array }[] = [];
  const lines: string[] = [];
  for (const input of inputs) {
    const paths = (await fs.isFile(input))
      ? [input]
      : (await fs.isDir(input))
        ? recurse
          ? (await fs.filesUnder(input)).sort()
          : null
        : undefined;
    if (paths === undefined) return { output: `zip warning: name not matched: ${input}\nzip error: Nothing to do!`, status: 12 };
    if (paths === null) {
      lines.push(`  adding: ${input}/ (stored 0%)`);
      continue;
    }
    for (const path of paths) {
      if (path === target) continue;
      const name = junk ? path.slice(path.lastIndexOf("/") + 1) : path;
      const bytes = await fs.read(path);
      const replaced = existing.some((e) => e.name === name);
      entries.push({ name, bytes });
      lines.push(`  ${replaced ? "updating" : "adding"}: ${name} (deflated)`);
    }
  }
  const added = new Set(entries.map((e) => e.name));
  const kept = existing.filter((e) => !added.has(e.name));
  await fs.write(target, await zipArchive([...kept, ...entries]));
  return { output: quiet ? "" : lines.join("\n"), status: 0 };
}
