// SPDX-License-Identifier: MPL-2.0
/** Approved normal-import safety budgets (decimal bytes). */
import { Unzip, UnzipInflate, UnzipPassThrough, unzipSync, type Unzipped } from 'fflate';
export const IMPORT_LIMITS = Object.freeze({
  inputBytes: 64_000_000,
  expandedBytes: 128_000_000,
  entryBytes: 32_000_000,
  entries: 1_000,
  records: 100_000,
  depth: 32,
});

export type ImportLimitKind = keyof typeof IMPORT_LIMITS;
export type ImportLimits = { readonly [K in ImportLimitKind]: number };
export class ImportLimitError extends Error {
  readonly code = 'import-limit';
  constructor(readonly limit: ImportLimitKind, readonly maximum: number) {
    super(`Import exceeds the supported ${limit} safety limit (${maximum}).`);
    this.name = 'ImportLimitError';
  }
}
export class ImportUnsupportedError extends Error {
  readonly code = 'import-unsupported';
  constructor(message = 'This runtime cannot safely extract this archive. Nothing was imported.') {
    super(message);
    this.name = 'ImportUnsupportedError';
  }
}

export function enforceImportLimit(kind: ImportLimitKind, actual: number, limits: ImportLimits = IMPORT_LIMITS): void {
  if (!Number.isSafeInteger(actual) || actual > limits[kind]) {
    throw new ImportLimitError(kind, limits[kind]);
  }
}

/** Must be called before converting bytes to text or handing them to a parser. */
export function utf8ByteLength(text: string, stopAfter = Number.MAX_SAFE_INTEGER): number {
  let size = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) size += 1;
    else if (c < 0x800) size += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) { size += 4; i++; }
      else size += 3; // WHATWG UTF-8 encodes an unpaired surrogate as U+FFFD.
    } else size += 3; // Includes unpaired low surrogates (also replaced by U+FFFD).
    if (size > stopAfter) return size;
  }
  return size;
}

export function checkImportInput(file: { bytes?: Uint8Array; text?: string }, limits: ImportLimits = IMPORT_LIMITS): void {
  if (file.bytes) enforceImportLimit('inputBytes', file.bytes.byteLength, limits);
  if (file.text !== undefined) {
    // UTF-8 size, computed without allocating a second encoded copy.
    enforceImportLimit('inputBytes', utf8ByteLength(file.text, limits.inputBytes), limits);
  }
}

const COUNTED_ARRAYS = new Set(['features', 'places', 'data', 'lists', 'tags', 'tag_mappings', 'items', 'media']);

/** Validate JSON nesting and aggregate count-bearing arrays before JSON.parse allocates objects. */
export function validateJsonText(text: string, limits: ImportLimits = IMPORT_LIMITS): void {
  type Frame = { kind: '{' | '['; key?: string; currentKey?: string | undefined; keyExpected?: boolean; escape?: boolean; string?: boolean; stringStart?: number; readingKey?: boolean };
  const stack: Frame[] = [];
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const top = stack[stack.length - 1];
    if (top?.string) {
      if (top.escape) top.escape = false;
      else if (ch === '\\') top.escape = true;
      else if (ch === '"') {
        top.string = false;
        if (top.kind === '{' && top.readingKey) {
          try { top.currentKey = JSON.parse(text.slice(top.stringStart!, i + 1)) as string; } catch { top.currentKey = undefined; }
          top.readingKey = false;
        }
      }
      continue;
    }
    if (ch === '"') {
      if (top) {
        if (top.kind === '[' && COUNTED_ARRAYS.has(top.key ?? '')) {
          count++;
          enforceImportLimit('records', count, limits);
        }
        top.string = true;
        top.stringStart = i;
        if (top.kind === '{' && top.keyExpected) top.readingKey = true;
      }
      continue;
    }
    if (ch === '{' || ch === '[') {
      if (top?.kind === '[' && COUNTED_ARRAYS.has(top.key ?? '')) {
        count++;
        enforceImportLimit('records', count, limits);
      }
      if (stack.length + 1 > limits.depth) throw new ImportLimitError('depth', limits.depth);
      const key = top?.kind === '{' ? top.currentKey : undefined;
      if (top?.kind === '{') top.currentKey = undefined;
      stack.push({ kind: ch, ...(key !== undefined && { key }), keyExpected: true });
    } else if (ch === '}' || ch === ']') stack.pop();
    else if (ch === ',' && top?.kind === '{') top.keyExpected = true;
    else if (ch === ':' && top?.kind === '{') top.keyExpected = false;
    else if (top?.kind === '[' && !/\s/.test(ch) && ch !== ',') {
      if (COUNTED_ARRAYS.has(top.key ?? '')) {
        count++;
        enforceImportLimit('records', count, limits);
      }
      // Do not count subsequent characters of scalar values; jump strings handled above.
      while (i + 1 < text.length && !/[,\]\s]/.test(text[i + 1]!)) i++;
    }
  }
}

/** Read ZIP central-directory metadata through fflate without inflating any member. */
export function inspectZip(bytes: Uint8Array, limits: ImportLimits = IMPORT_LIMITS): { name: string; size: number }[] {
  const entries: { name: string; size: number }[] = [];
  const names = new Set<string>();
  let expanded = 0;
  // Returning false makes fflate skip decompression. Metadata is checked before
  // any selected member can be allocated by the subsequent extraction pass.
  unzipSync(bytes, { filter: (entry) => {
    if (entries.length >= limits.entries) throw new ImportLimitError('entries', limits.entries);
    if (!Number.isSafeInteger(entry.originalSize) || entry.originalSize < 0) throw new ImportUnsupportedError('Archive entry size is unavailable. Nothing was imported.');
    if (names.has(entry.name)) throw new ImportUnsupportedError('Archive contains ambiguous duplicate file names. Nothing was imported.');
    names.add(entry.name);
    entries.push({ name: entry.name, size: entry.originalSize });
    return false;
  } });
  return entries;
}

/** Decompress only named members, bounding every emitted chunk before retaining it. */
export function extractZipSelected(bytes: Uint8Array, names: ReadonlySet<string>, limits: ImportLimits = IMPORT_LIMITS): Unzipped {
  const metadata = inspectZip(bytes, limits);
  const selected = metadata.filter((e) => names.has(e.name));
  let expectedTotal = 0;
  for (const e of selected) {
    enforceImportLimit('entryBytes', e.size, limits);
    expectedTotal += e.size;
    enforceImportLimit('expandedBytes', expectedTotal, limits);
  }
  const parts = new Map<string, Uint8Array[]>();
  const sizes = new Map<string, number>();
  let actualTotal = 0;
  let failure: Error | undefined;
  const unzip = new Unzip((file) => {
    if (failure || !names.has(file.name)) return;
    if (file.originalSize !== undefined) enforceImportLimit('entryBytes', file.originalSize, limits);
    const chunks: Uint8Array[] = [];
    parts.set(file.name, chunks);
    sizes.set(file.name, 0);
    file.ondata = (err, data) => {
      if (failure) { file.terminate(); return; }
      if (err) { failure = new ImportUnsupportedError('This archive uses an unsupported or invalid compression method. Nothing was imported.'); return; }
      const size = (sizes.get(file.name) ?? 0) + data.byteLength;
      if (size > limits.entryBytes) { failure = new ImportLimitError('entryBytes', limits.entryBytes); file.terminate(); return; }
      actualTotal += data.byteLength;
      if (actualTotal > limits.expandedBytes) { failure = new ImportLimitError('expandedBytes', limits.expandedBytes); file.terminate(); return; }
      sizes.set(file.name, size);
      chunks.push(data);
    };
    try { file.start(); }
    catch { failure = new ImportUnsupportedError(); }
  });
  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);
  try { unzip.push(bytes, true); }
  catch { throw failure ?? new ImportUnsupportedError(); }
  if (failure) throw failure;
  const out: Unzipped = {};
  for (const [name, chunks] of parts) {
    const size = sizes.get(name) ?? 0;
    if (metadata.find((e) => e.name === name)?.size !== size) {
      throw new ImportUnsupportedError('Archive entry length did not match its declared size. Nothing was imported.');
    }
    const joined = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) { joined.set(chunk, at); at += chunk.byteLength; }
    out[name] = joined;
  }
  return out;
}
