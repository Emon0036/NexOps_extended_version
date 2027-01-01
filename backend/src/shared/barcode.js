/**
 * Deterministic Code 128B barcode encoder (SVG) for printable product labels.
 * Zero external dependencies. Supports ASCII 32..126.
 */

// Standard Code 128 bar/space width patterns (indices 0..106)
const PATTERNS = [
  '212222',
  '222122',
  '222221',
  '121223',
  '121322',
  '131222',
  '122213',
  '122312',
  '132212',
  '221213',
  '221312',
  '231212',
  '112232',
  '122132',
  '122231',
  '113222',
  '123122',
  '123221',
  '223211',
  '221132',
  '221231',
  '213212',
  '223112',
  '312131',
  '311222',
  '321122',
  '321221',
  '312212',
  '322112',
  '322211',
  '212123',
  '212321',
  '232121',
  '111323',
  '131123',
  '131321',
  '112313',
  '132113',
  '132311',
  '211313',
  '231113',
  '231311',
  '112133',
  '112331',
  '132131',
  '113123',
  '113321',
  '133121',
  '313121',
  '211331',
  '231131',
  '213113',
  '213311',
  '213131',
  '311123',
  '311321',
  '331121',
  '312113',
  '312311',
  '332111',
  '314111',
  '221411',
  '431111',
  '111224',
  '111422',
  '121124',
  '121421',
  '141122',
  '141221',
  '112214',
  '112412',
  '122114',
  '122411',
  '142112',
  '142211',
  '241211',
  '221114',
  '413111',
  '241112',
  '134111',
  '111242',
  '121142',
  '121241',
  '114212',
  '124112',
  '124211',
  '411212',
  '421112',
  '421211',
  '212141',
  '214121',
  '412121',
  '111143',
  '111341',
  '131141',
  '114113',
  '114311',
  '411113',
  '411311',
  '113141',
  '114131',
  '311141',
  '411131',
  '211412',
  '211214',
  '211232',
  '2331112',
];

const START_B = 104;
const STOP = 106;

/**
 * Encodes a string into Code 128B module bars.
 * @param {string} raw
 */
export function encodeCode128B(raw) {
  const value = String(raw ?? '')
    .replace(/[^\x20-\x7e]/g, '')
    .slice(0, 48);
  if (!value) return null;
  const codes = [START_B];
  let checksum = START_B;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i) - 32;
    codes.push(code);
    checksum += code * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(STOP);

  const rects = [];
  let x = 10; // quiet zone
  for (const code of codes) {
    const pattern = PATTERNS[code];
    for (let i = 0; i < pattern.length; i += 1) {
      const w = Number(pattern[i]) * 2;
      if (i % 2 === 0) rects.push({ x, w });
      x += w;
    }
  }
  return { value, width: x + 10, height: 60, rects };
}

/**
 * Renders a self-contained SVG string for a Code 128B barcode.
 * @param {string} raw
 */
export function barcodeSvg(raw) {
  const encoded = encodeCode128B(raw);
  if (!encoded) return null;
  const bars = encoded.rects
    .map((r) => `<rect x="${r.x}" y="4" width="${r.w}" height="44" fill="#111"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${encoded.width} ${encoded.height}" role="img" aria-label="Barcode ${encoded.value}"><rect width="100%" height="100%" fill="#fff"/>${bars}</svg>`;
}

/**
 * Generates an EAN-13-like deterministic internal barcode from businessId + productId.
 * Prefix 200..299 is reserved by GS1 for in-store / internal numbering.
 */
export function generateInternalBarcode(businessId, productId) {
  const b = String(businessId).padStart(4, '0').slice(-4);
  const p = String(productId).padStart(5, '0').slice(-5);
  const base12 = `200${b}${p}`;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(base12[i]) * (i % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return `${base12}${check}`;
}
