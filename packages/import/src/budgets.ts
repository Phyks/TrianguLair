// SPDX-License-Identifier: MPL-2.0
/** Approved normal-import safety budgets (decimal bytes). */
import { unzipSync } from 'fflate';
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

export function enforceImportLimit(kind: ImportLimitKind, actual: number, limits: ImportLimits = IMPORT_LIMITS): void {
  if (!Number.isSafeInteger(actual) || actual > limits[kind]) {
    throw new ImportLimitError(kind, limits[kind]);
  }
}

/** Must be called before converting bytes to text or handing them to a parser. */
export function checkImportInput(file: { bytes?: Uint8Array; text?: string }, limits: ImportLimits = IMPORT_LIMITS): void {
  if (file.bytes) enforceImportLimit('inputBytes', file.bytes.byteLength, limits);
  else if (file.text !== undefined) {
    // UTF-8 size, computed without allocating a second encoded copy.
    let size = 0;
    for (let i = 0; i < file.text.length; i++) {
      const c = file.text.charCodeAt(i);
      size += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdbff ? 4 : c >= 0xdc00 && c <= 0xdfff ? 0 : 3;
      if (size > limits.inputBytes) throw new ImportLimitError('inputBytes', limits.inputBytes);
    }
    enforceImportLimit('inputBytes', size, limits);
  }
}

/** Read ZIP central-directory metadata through fflate without inflating any member. */
export function inspectZip(bytes: Uint8Array): { name: string; size: number }[] {
  const entries: { name: string; size: number }[] = [];
  let expanded = 0;
  // Returning false makes fflate skip decompression. Metadata is checked before
  // any selected member can be allocated by the subsequent extraction pass.
  unzipSync(bytes, { filter: (entry) => {
    if (entries.length >= IMPORT_LIMITS.entries) throw new ImportLimitError('entries', IMPORT_LIMITS.entries);
    enforceImportLimit('entryBytes', entry.originalSize);
    expanded += entry.originalSize;
    enforceImportLimit('expandedBytes', expanded);
    entries.push({ name: entry.name, size: entry.originalSize });
    return false;
  } });
  return entries;
}
