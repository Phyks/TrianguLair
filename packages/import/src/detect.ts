// SPDX-License-Identifier: MPL-2.0
/**
 * One entry point for a picked file: detects the format from the bytes and
 * the file name, then runs the matching reader. A CSV that is neither a
 * Google list nor a recognized app export is returned as `needsMapping`
 * with a guessed mapping, for the column-mapping screen.
 */
import { parseCsv, stripBom, type CsvTable } from './csv.ts';
import { guessMapping, isGoogleSavedCsv, parseCsvWithMapping, parseGoogleSavedCsv, type ColumnMapping } from './formats/csv.ts';
import { isGoogleLabeledPlaces, isGoogleSavedPlaces, parseGenericGeoJson, parseGoogleLabeledPlaces, parseGoogleSavedPlaces } from './formats/geojson.ts';
import { isZip, looksLikeKml, parseKml, parseKmz } from './formats/kml.ts';
import { isTriangulairArchive, isTriangulairExport, parseTriangulairArchive, parseTriangulairExport } from './formats/triangulair.ts';
import { isMapstrCsv, isMapstrGeoJson, isMapstrZip, parseMapstr, parseMapstrZip } from './formats/mapstr.ts';
import { isPinDropJson, looksLikePinDropText, parsePinDrop } from './formats/pindrop.ts';
import type { ImportFile, ParseResult } from './model.ts';
import { baseName, bytesToText } from './util.ts';
import { checkImportInput, enforceImportLimit, ImportLimitError } from './budgets.ts';

export type ReadOutcome =
  | { kind: 'parsed'; result: ParseResult }
  /** A generic CSV: confirm or correct the mapping, then call `parseCsvWithMapping`. */
  | { kind: 'needsMapping'; table: CsvTable; mapping: ColumnMapping; unmapped: number[]; fileName: string }
  /**
   * `invalid-json`: the file starts like JSON (GeoJSON) but is not valid JSON, e.g. cut short;
   * `invalid-pindrop`: the same for a file that looks like a Pin Drop export.
   */
  | { kind: 'error'; code: 'unreadable' | 'unknown-format' | 'empty' | 'too-new' | 'invalid-json' | 'invalid-pindrop'; detail?: string };

function textOf(file: ImportFile): string {
  if (file.text !== undefined) return stripBom(file.text);
  if (file.bytes) return stripBom(bytesToText(file.bytes));
  return '';
}

export function readImportFile(file: ImportFile): ReadOutcome {
  const name = file.name ?? '';
  const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
  try {
    checkImportInput(file);
    if (isZip(file.bytes) || ext === 'kmz' || ext === 'zip') {
      if (!file.bytes) return { kind: 'error', code: 'unreadable' };
      // My own export with photos, a Mapstr export, or a KMZ.
      if (isMapstrZip(file.bytes)) {
        try {
          return { kind: 'parsed', result: parseMapstrZip(file.bytes) };
        } catch (e) {
          // Both files unusable (no CSV, and a GeoJSON that is not valid JSON).
          return { kind: 'error', code: 'invalid-json', detail: e instanceof Error ? e.message : String(e) };
        }
      }
      if (isTriangulairArchive(file.bytes)) {
        try {
          return { kind: 'parsed', result: parseTriangulairArchive(file.bytes) };
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          return { kind: 'error', code: /newer version/.test(msg) ? 'too-new' : 'unreadable', detail: msg };
        }
      }
      return { kind: 'parsed', result: parseKmz(file.bytes) };
    }
    const text = textOf(file);
    if (!text.trim()) return { kind: 'error', code: 'empty' };
    const head = text.trimStart();
    if (head.startsWith('{') || head.startsWith('[')) {
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return { kind: 'error', code: looksLikePinDropText(text) ? 'invalid-pindrop' : 'invalid-json' };
      }
      if (isTriangulairExport(json)) {
        try {
          const result = parseTriangulairExport(json);
          enforceImportLimit('records', result.places.length);
          return { kind: 'parsed', result };
        } catch (e) {
          return { kind: 'error', code: 'too-new', detail: e instanceof Error ? e.message : String(e) };
        }
      }
      if (isGoogleSavedPlaces(json)) return parsed(parseGoogleSavedPlaces(json));
      if (isGoogleLabeledPlaces(json, name)) return parsed(parseGoogleLabeledPlaces(json));
      if (isMapstrGeoJson(json)) return parsed(parseMapstr({ geojson: text }));
      if (isPinDropJson(json)) return parsed(parsePinDrop(json));
      const r = parseGenericGeoJson(json);
      if (r.places.length === 0 && !(json as { type?: string }).type) return { kind: 'error', code: 'unknown-format' };
      enforceImportLimit('records', r.places.length);
      return parsed(r);
    }
    if (head.startsWith('<')) {
      if (!looksLikeKml(head)) return { kind: 'error', code: 'unknown-format', detail: 'xml' };
      return parsed(parseKml(text));
    }
    // Anything else is read as CSV / TSV.
    const table = parseCsv(text);
    enforceImportLimit('records', table.rows.length);
    if (table.headers.length < 2 || table.rows.length === 0) return { kind: 'error', code: table.headers.length < 2 ? 'unknown-format' : 'empty' };
    if (isGoogleSavedCsv(table)) return parsed(parseGoogleSavedCsv(table, name));
    if (isMapstrCsv(table)) return parsed(parseMapstr({ csv: text }));
    const { mapping, unmapped } = guessMapping(table);
    return { kind: 'needsMapping', table, mapping, unmapped, fileName: baseName(name) };
  } catch (e) {
    if (e instanceof ImportLimitError) return { kind: 'error', code: 'unreadable', detail: e.message };
    return { kind: 'error', code: 'unreadable', detail: e instanceof Error ? e.message : String(e) };
  }
}

function parsed(result: ParseResult): ReadOutcome {
  enforceImportLimit('records', result.places.length);
  return { kind: 'parsed', result };
}

/** Generic CSV once the mapping is confirmed; `fileTag` adds the file name as a tag (optional). */
export function readCsvWithMapping(table: CsvTable, mapping: ColumnMapping, fileTag?: string): ParseResult {
  return parseCsvWithMapping(table, mapping, fileTag ? { listTag: fileTag } : {});
}
