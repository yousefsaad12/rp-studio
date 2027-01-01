export interface SyntheticTarEntry {
  name: string;
  typeflag: "0" | "1" | "2" | "5" | "6";
  content?: string | Buffer;
  linkname?: string;
}

function writeOctal(
  buf: Buffer,
  offset: number,
  length: number,
  value: number,
): void {
  const str = value.toString(8).padStart(length - 1, "0");
  buf.write(str, offset, length - 1, "ascii");
  buf[offset + length - 1] = 0;
}

/**
 * Builds an authentic POSIX ustar tar buffer (with valid header checksums)
 * so security tests can feed hostile paths, symlinks, hardlinks, and FIFOs
 * directly into `extractTarStream` without needing OS symlink privileges.
 */
export function buildTarBuffer(entries: readonly SyntheticTarEntry[]): Buffer {
  const chunks: Buffer[] = [];

  for (const entry of entries) {
    const body =
      entry.content === undefined
        ? Buffer.alloc(0)
        : typeof entry.content === "string"
          ? Buffer.from(entry.content, "utf8")
          : entry.content;

    const header = Buffer.alloc(512, 0);
    header.write(entry.name, 0, 100, "utf8");
    writeOctal(header, 100, 8, entry.typeflag === "5" ? 0o755 : 0o644);
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, body.length);
    writeOctal(header, 136, 12, Math.floor(Date.now() / 1000));
    header.fill(0x20, 148, 156);
    header.write(entry.typeflag, 156, 1, "ascii");
    if (entry.linkname) {
      header.write(entry.linkname, 157, 100, "utf8");
    }
    header.write("ustar\0", 257, 6, "ascii");
    header.write("00", 263, 2, "ascii");

    let checksum = 0;
    for (let i = 0; i < 512; i += 1) {
      checksum += header[i] ?? 0;
    }
    header.write(checksum.toString(8).padStart(6, "0"), 148, 6, "ascii");
    header[154] = 0;
    header[155] = 0x20;

    chunks.push(header);
    if (body.length > 0) {
      chunks.push(body);
      const remainder = body.length % 512;
      if (remainder !== 0) {
        chunks.push(Buffer.alloc(512 - remainder, 0));
      }
    }
  }

  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}
