import { accentTextColor } from '../storefront/color.js';

/**
 * One layout for every email, from a list of blocks, as HTML and as plain text. Email programs
 * ignore most modern CSS, so the HTML is tables with inline styles and system fonts, one button,
 * and no script, form or outside stylesheet. Every value is escaped here, in one place.
 */

const FONT =
  "'Segoe UI', -apple-system, BlinkMacSystemFont, 'Noto Sans Bengali', 'Hind Siliguri', Roboto, Helvetica, Arial, sans-serif";
const INK = '#1c1f23';
const MUTED = '#5c636b';
const LINE = '#e4e6e9';

export function escapeHtml(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}
const lines = (value) => escapeHtml(value).replace(/\r?\n/g, '<br>');
/** Only our own absolute links; anything else renders as text. */
const safeUrl = (url) => (/^https?:\/\/[^\s"'<>]+$/.test(url ?? '') ? url : null);

const row = (html, padding = '0 32px 20px') =>
  `<tr><td style="padding:${padding};font-family:${FONT};font-size:15px;line-height:1.6;color:${INK}">${html}</td></tr>`;

const HTML = {
  text: ({ text }) => row(lines(text)),
  muted: ({ text }) => row(`<span style="font-size:13px;color:${MUTED}">${lines(text)}</span>`),
  callout: ({ title, text }) =>
    row(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:14px 16px;background:#f5f6f7;border-radius:8px;font-family:${FONT};font-size:15px;line-height:1.6;color:${INK}">${title ? `<strong>${escapeHtml(title)}</strong><br>` : ''}${lines(text)}</td></tr></table>`,
    ),
  facts: ({ rows }) =>
    row(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows
        .map(
          ([label, value]) =>
            `<tr><td style="padding:5px 12px 5px 0;width:38%;vertical-align:top;font-family:${FONT};font-size:14px;color:${MUTED}">${escapeHtml(label)}</td><td style="padding:5px 0;vertical-align:top;font-family:${FONT};font-size:14px;color:${INK};word-break:break-word">${lines(value)}</td></tr>`,
        )
        .join('')}</table>`,
    ),
  items: ({ items, totals, headings }) => {
    const cell = `font-family:${FONT};font-size:14px;color:${INK};padding:12px 0;border-top:1px solid ${LINE};vertical-align:top`;
    const head = `font-family:${FONT};font-size:12px;color:${MUTED};padding:0 0 8px;font-weight:normal`;
    const list = items
      .map((item) => {
        const src = safeUrl(item.image);
        return `<tr><td style="${cell}"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${
          src
            ? `<td style="padding-right:12px;vertical-align:top"><img src="${escapeHtml(src)}" width="52" height="52" alt="" style="display:block;border-radius:6px;object-fit:cover;background:#f5f6f7"></td>`
            : ''
        }<td style="font-family:${FONT};font-size:14px;line-height:1.45;color:${INK};word-break:break-word">${escapeHtml(item.name)}${
          item.detail
            ? `<br><span style="font-size:13px;color:${MUTED}">${escapeHtml(item.detail)}</span>`
            : ''
        }</td></tr></table></td><td align="center" style="${cell};padding-left:8px;white-space:nowrap">${escapeHtml(item.quantity)}</td><td align="right" style="${cell};padding-left:8px;white-space:nowrap">${escapeHtml(item.unit)}</td><td align="right" style="${cell};padding-left:12px;white-space:nowrap">${escapeHtml(item.total)}</td></tr>`;
      })
      .join('');
    const sums = totals
      .map(([label, value, strong]) => {
        const style = strong
          ? `font-family:${FONT};font-size:17px;font-weight:bold;color:${INK};padding:12px 0 0;border-top:2px solid ${INK}`
          : `font-family:${FONT};font-size:14px;color:${MUTED};padding:4px 0`;
        return `<tr><td style="${style}">${escapeHtml(label)}</td><td align="right" style="${style};white-space:nowrap">${escapeHtml(value)}</td></tr>`;
      })
      .join('');
    return row(
      `<table width="100%" cellpadding="0" cellspacing="0"><tr><th align="left" style="${head}">${escapeHtml(headings[0])}</th><th align="center" style="${head};padding-left:8px">${escapeHtml(headings[1])}</th><th align="right" style="${head};padding-left:8px">${escapeHtml(headings[2])}</th><th align="right" style="${head};padding-left:12px">${escapeHtml(headings[3])}</th></tr>${list}</table><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px;border-top:1px solid ${LINE}"><tr><td colspan="2" style="height:8px;font-size:0;line-height:0">&nbsp;</td></tr>${sums}</table>`,
    );
  },
  button: ({ label, url }, brand) => {
    const href = safeUrl(url);
    if (!href) return '';
    return row(
      `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:${brand.accent};border-radius:8px"><a href="${escapeHtml(href)}" style="display:inline-block;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:bold;color:${accentTextColor(brand.accent)};text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`,
      '4px 32px 24px',
    );
  },
};

const TEXT = {
  text: ({ text }) => [text],
  muted: ({ text }) => [text],
  callout: ({ title, text }) => [title ? `${title}: ${text}` : text],
  facts: ({ rows }) => [rows.map(([label, value]) => `${label}: ${value}`).join('\n')],
  items: ({ items, totals }) => [
    items
      .map(
        (item) =>
          `${item.name}${item.detail ? ` (${item.detail})` : ''}\n  ${item.quantity} × ${item.unit} = ${item.total}`,
      )
      .join('\n'),
    totals.map(([label, value]) => `${label}: ${value}`).join('\n'),
  ],
  button: ({ label, url }) => [`${label}: ${url}`],
};

/**
 * @param {{ lang: 'en' | 'bn', subject: string, heading: string, preheader?: string,
 *   brand: { name: string, accent: string, logo?: string | null },
 *   blocks: Array<{ type: string }>, footer: string[] }} mail
 * @returns {{ html: string, text: string }}
 */
export function renderEmail({ lang, subject, heading, preheader, brand, blocks, footer }) {
  const accent = /^#[0-9a-f]{6}$/i.test(brand.accent ?? '') ? brand.accent : '#1c1f23';
  const look = { ...brand, accent };
  const logo = safeUrl(brand.logo);
  const shown = blocks.filter(Boolean);
  const html = `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f2f4">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(preheader ?? heading)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f2f4"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:12px">
<tr><td style="padding:28px 32px 0;font-family:${FONT};font-size:17px;font-weight:bold;color:${INK}">${
    logo
      ? `<img src="${escapeHtml(logo)}" height="44" alt="${escapeHtml(brand.name)}" style="display:block;height:44px;width:auto;max-width:200px;border:0">`
      : escapeHtml(brand.name)
  }</td></tr>
<tr><td style="padding:24px 32px 14px;font-family:${FONT}"><h1 style="margin:0;font-size:22px;line-height:1.35;font-weight:bold;color:${INK}">${escapeHtml(heading)}</h1></td></tr>
${shown.map((block) => HTML[block.type](block, look)).join('\n')}
<tr><td style="padding:20px 32px 28px;border-top:1px solid ${LINE};font-family:${FONT};font-size:12.5px;line-height:1.6;color:${MUTED}">${footer
    .filter(Boolean)
    .map(lines)
    .join('<br>')}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    heading,
    ...shown.flatMap((block) => TEXT[block.type](block)),
    `--\n${footer.filter(Boolean).join('\n')}`,
  ].join('\n\n');
  return { html, text };
}
