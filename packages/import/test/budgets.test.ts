import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { checkImportInput, enforceImportLimit, extractZipSelected, IMPORT_LIMITS, ImportLimitError, validateJsonText } from '../src/budgets.ts';
import { readCsvWithMapping, readImportFile } from '../src/detect.ts';
import { parseCsv } from '../src/csv.ts';
import { kmlFromKmz } from '../src/formats/kml.ts';

describe('normal import budgets', () => {
  it('publishes the approved decimal ceilings and rejects one byte over', () => {
    expect(IMPORT_LIMITS).toEqual({ inputBytes: 64_000_000, expandedBytes: 128_000_000, entryBytes: 32_000_000, entries: 1_000, records: 100_000, depth: 32 });
    const small = { ...IMPORT_LIMITS, inputBytes: 4, entryBytes: 4, expandedBytes: 8, entries: 2, records: 3, depth: 2 };
    expect(() => enforceImportLimit('entryBytes', 5, small)).toThrow(ImportLimitError);
    expect(() => checkImportInput({ bytes: new Uint8Array(5) }, small)).toThrow(ImportLimitError);
  });

  it('keeps ordinary GeoJSON import working and rejects too many records before preview', () => {
    const small = { ...IMPORT_LIMITS, records: 1, depth: 4 };
    const one = '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{},"geometry":null}]}';
    expect(readImportFile({ name: 'places.geojson', text: one }, small).kind).toBe('parsed');
    expect(readImportFile({ name: 'places.geojson', text: one.replace('}]', '},{\"type\":\"Feature\",\"properties\":{},\"geometry\":null}]') }, small))
      .toMatchObject({ kind: 'error', code: 'limit' });
    expect(() => validateJsonText('{"features":[{},{}]}', { ...IMPORT_LIMITS, records: 1 })).toThrow(ImportLimitError);
    expect(() => validateJsonText('{"tags":["a","b"]}', { ...IMPORT_LIMITS, records: 1 })).toThrow(ImportLimitError);
    expect(() => validateJsonText('{"a":{"b":{"c":1}}}', { ...IMPORT_LIMITS, depth: 2 })).toThrow(ImportLimitError);
    expect(readImportFile({ name: 'nested.json', text: '{"a":{"b":{"c":1}}}' }, { ...IMPORT_LIMITS, depth: 2 }))
      .toMatchObject({ kind: 'error', code: 'limit' });
    expect(readImportFile({ name: 'places.kml', text: '<kml><a><b><c/></b></a></kml>' }, { ...IMPORT_LIMITS, depth: 2 }))
      .toMatchObject({ kind: 'error', code: 'limit' });
  });

  it('applies injected record limits to the mapped CSV entry point', () => {
    const table = parseCsv('name,lat,lon\nA,1,2\nB,3,4');
    expect(() => readCsvWithMapping(table, { name: 0, lat: 1, lon: 2 }, undefined, { ...IMPORT_LIMITS, records: 1 }))
      .toThrow(ImportLimitError);
  });

  it('bounds actual selected-member extraction and ignores unselected members', () => {
    const zip = zipSync({ 'doc.kml': strToU8('<kml><Document/></kml>'), 'unused.dat': strToU8('this entry is deliberately not selected') });
    const limits = { ...IMPORT_LIMITS, entryBytes: 100, expandedBytes: 100 };
    expect(extractZipSelected(zip, new Set(['doc.kml']), limits)['doc.kml']?.byteLength).toBeGreaterThan(0);
    expect(() => extractZipSelected(zip, new Set(['unused.dat']), { ...limits, entryBytes: 3 })).toThrow(ImportLimitError);
  });

  it('returns a typed refusal from the picked-file detector before producing a preview result', () => {
    const zip = zipSync({ 'doc.kml': strToU8('<kml><Document><Placemark><name>One</name></Placemark></Document></kml>') });
    const outcome = readImportFile({ name: 'places.kmz', bytes: zip }, { ...IMPORT_LIMITS, entryBytes: 8 });
    expect(outcome).toMatchObject({ kind: 'error', code: 'limit' });
  });

  it('selects doc.kml without inflating unrelated KML members', () => {
    const zip = zipSync({ 'doc.kml': strToU8('<kml><Document/></kml>'), 'other.kml': strToU8('<kml><Document/></kml>') });
    expect(kmlFromKmz(zip)).toContain('<Document');
  });

  it('uses UTF-8 replacement semantics for lone surrogates and checks bytes and text', () => {
    const limits = { ...IMPORT_LIMITS, inputBytes: 3 };
    expect(() => checkImportInput({ bytes: new Uint8Array([1]), text: '\ud800' }, limits)).not.toThrow();
    expect(() => checkImportInput({ bytes: new Uint8Array([1]), text: '\ud800x' }, limits)).toThrow(ImportLimitError);
  });
});
