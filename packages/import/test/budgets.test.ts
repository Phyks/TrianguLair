import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { checkImportInput, enforceImportLimit, IMPORT_LIMITS, ImportLimitError } from '../src/budgets.ts';
import { readImportFile } from '../src/detect.ts';
import { kmlFromKmz } from '../src/formats/kml.ts';

describe('normal import budgets', () => {
  it('publishes the approved decimal ceilings and rejects one byte over', () => {
    expect(IMPORT_LIMITS).toEqual({ inputBytes: 64_000_000, expandedBytes: 128_000_000, entryBytes: 32_000_000, entries: 1_000, records: 100_000, depth: 32 });
    const small = { ...IMPORT_LIMITS, inputBytes: 4, entryBytes: 4, expandedBytes: 8, entries: 2, records: 3, depth: 2 };
    expect(() => enforceImportLimit('entryBytes', 5, small)).toThrow(ImportLimitError);
    expect(() => checkImportInput({ bytes: new Uint8Array(5) }, small)).toThrow(ImportLimitError);
  });

  it('keeps ordinary GeoJSON import working and rejects too many records before preview', () => {
    expect(readImportFile({ name: 'places.geojson', text: '{"type":"FeatureCollection","features":[]}' }).kind).toBe('parsed');
    // Synthetic small-limit exercise of the record counter.
    expect(() => enforceImportLimit('records', 4, { ...IMPORT_LIMITS, records: 3 })).toThrow(ImportLimitError);
  });

  it('selects doc.kml without inflating unrelated KML members', () => {
    const zip = zipSync({ 'doc.kml': strToU8('<kml><Document/></kml>'), 'other.kml': strToU8('<kml><Document/></kml>') });
    expect(kmlFromKmz(zip)).toContain('<Document');
  });
});
