import { BlobReader, Uint8ArrayWriter, ZipReader, configure, type Entry, type FileEntry } from '@zip.js/zip.js';
import { ParseError } from './errors';
import { baseName, titleFromFileName } from './title';

/** Refuse chat texts larger than this (zip-bomb / wrong-file guard). A 40,000-message export is ~3-6 MB. */
export const MAX_CHAT_BYTES = 50 * 1024 * 1024; // a 40k-message export is ~3-6 MB; more would exhaust a phone worker

let zipConfigured = false;
function ensureZipConfigured(): void {
  if (zipConfigured) return;
  // We already run inside a worker; zip.js must not spawn its own.
  configure({ useWebWorkers: false });
  zipConfigured = true;
}

function isZipMagic(b: Uint8Array): boolean {
  // "PK\3\4" local file header, "PK\5\6" empty archive, "PK\7\8" spanned archive.
  return (
    b.length >= 4 &&
    b[0] === 0x50 &&
    b[1] === 0x4b &&
    ((b[2] === 0x03 && b[3] === 0x04) || (b[2] === 0x05 && b[3] === 0x06) || (b[2] === 0x07 && b[3] === 0x08))
  );
}

function extensionOf(name: string): string {
  const base = baseName(name);
  const dot = base.lastIndexOf('.');
  return dot === -1 ? '' : base.slice(dot + 1).toLowerCase();
}

function fileNameOf(file: Blob): string | undefined {
  const name = (file as { name?: unknown }).name;
  return typeof name === 'string' && name !== '' ? name : undefined;
}

function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8192);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
  return false;
}

/** UTF-8 by default (BOM stripped); UTF-16 only when a UTF-16 BOM is present. */
function decodeText(bytes: Uint8Array): string {
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  else if (looksBinary(bytes)) throw new ParseError('unsupported-file');
  let text = new TextDecoder(encoding).decode(bytes); // ignoreBOM: false strips a leading BOM
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text;
}

function isChatTextCandidate(path: string): boolean {
  const base = baseName(path);
  if (!/\.txt$/i.test(base)) return false;
  if (base.startsWith('._')) return false; // macOS AppleDouble resource fork
  return !/(?:^|\/)__MACOSX\//.test(path);
}

/**
 * Pick the chat text entry: `_chat.txt` (iPhone), else `WhatsApp Chat*.txt` (Android),
 * else the largest `.txt`. Only metadata is inspected here; nothing is decompressed.
 */
export function pickChatEntry(entries: readonly Entry[]): FileEntry | undefined {
  const texts = entries.filter((e): e is FileEntry => !e.directory && isChatTextCandidate(e.filename));
  const byName = (re: RegExp) => texts.find((e) => re.test(baseName(e.filename)));
  return (
    byName(/^_chat\.txt$/i) ??
    byName(/^WhatsApp[ _-]?Chat/i) ??
    texts.reduce<FileEntry | undefined>((best, e) => (!best || e.uncompressedSize > best.uncompressedSize ? e : best), undefined)
  );
}

async function readZip(file: Blob, outerName: string): Promise<{ text: string; fileName: string }> {
  ensureZipConfigured();
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false });
  try {
    let entries: Entry[];
    try {
      entries = await reader.getEntries(); // central directory only
    } catch {
      throw new ParseError('unsupported-file');
    }
    const entry = pickChatEntry(entries);
    if (entry === undefined) throw new ParseError('no-chat-file');
    if (entry.encrypted || entry.uncompressedSize > MAX_CHAT_BYTES) throw new ParseError('unsupported-file');

    let bytes: Uint8Array;
    try {
      bytes = await entry.getData(new Uint8ArrayWriter()); // the ONLY entry ever decompressed
    } catch {
      throw new ParseError('unsupported-file');
    }
    const text = decodeText(bytes);
    if (text.trim() === '') throw new ParseError('empty');

    // "_chat.txt" says nothing about the chat; the outer "WhatsApp Chat - X.zip" does.
    const inner = baseName(entry.filename);
    const fileName = titleFromFileName(inner) !== undefined || outerName === '' ? inner : baseName(outerName);
    return { text, fileName };
  } finally {
    await reader.close().catch(() => undefined);
  }
}

/**
 * Read an uploaded export. `.txt` is decoded as UTF-8 (BOM stripped). `.zip` (detected by magic
 * bytes or extension) is opened with zip.js and only the chat `.txt` entry is decompressed;
 * media entries are never read.
 *
 * Returns the text and the most informative file name for title inference.
 * @throws ParseError: 'empty', 'no-chat-file', 'unsupported-file'.
 */
export async function readChatFile(file: Blob, fileName?: string): Promise<{ text: string; fileName: string }> {
  const outerName = fileName ?? fileNameOf(file) ?? '';
  if (file.size === 0) throw new ParseError('empty');

  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (isZipMagic(head)) return readZip(file, outerName);
  if (extensionOf(outerName) === 'zip') throw new ParseError('unsupported-file');
  if (file.size > MAX_CHAT_BYTES) throw new ParseError('unsupported-file');

  const text = decodeText(new Uint8Array(await file.arrayBuffer()));
  if (text.trim() === '') throw new ParseError('empty');
  return { text, fileName: outerName === '' ? 'chat.txt' : baseName(outerName) };
}
