import { describe, expect, it } from 'vitest';
import { barcodeSvg, encodeCode128B, generateInternalBarcode } from '../src/shared/barcode.js';
import { escapeCsvCell, parseCsv, toCsv } from '../src/shared/csv.js';
import { computeBundleAvailability } from '../src/modules/operations/productAdvanced.service.js';

describe('CSV helper', () => {
  it('neutralizes spreadsheet formula prefixes and round-trips UTF-8 Bangla', () => {
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('+123')).toBe("'+123");
    const csv = toCsv(
      ['sku', 'name', 'price'],
      [
        ['TS-01', 'কটন টি-শার্ট, XL', '850.00'],
        ['PF-01', '=SUM(A1:A2)', '1500.00'],
      ],
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const parsed = parseCsv(csv);
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0].values.name).toBe('কটন টি-শার্ট, XL');
    expect(parsed.records[1].values.name).toBe("'=SUM(A1:A2)");
  });
});

describe('Barcode helper', () => {
  it('generates valid 13-digit internal barcodes and Code 128B SVGs', () => {
    const code = generateInternalBarcode('42', '109');
    expect(code).toMatch(/^200004200109\d$/);
    const encoded = encodeCode128B(code);
    expect(encoded.rects.length).toBeGreaterThan(20);
    const svg = barcodeSvg(code);
    expect(svg).toContain('<svg');
    expect(svg).toContain(`aria-label="Barcode ${code}"`);
  });
});

describe('Bundle availability derivation', () => {
  it('derives available bundle count strictly from minimum component stock', () => {
    expect(
      computeBundleAvailability([
        { stock_qty: 10, quantity: 2, status: 'active' },
        { stock_qty: 7, quantity: 3, status: 'active' },
      ]),
    ).toBe(2);
  });

  it('returns 0 when any component is inactive or out of stock', () => {
    expect(
      computeBundleAvailability([
        { stock_qty: 10, quantity: 1, status: 'active' },
        { stock_qty: 5, quantity: 1, status: 'archived' },
      ]),
    ).toBe(0);
    expect(computeBundleAvailability([])).toBe(0);
  });
});
