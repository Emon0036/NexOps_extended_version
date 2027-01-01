import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PREVIEWS, samplePreview } from '../src/modules/email/samples.js';

/**
 * Writes every email template, in English and Bangla, as an HTML file with made-up facts. Open
 * index.html in a browser to look at them. Nothing is sent, and no database or key is needed.
 *
 *   npm run mail:preview
 */
const dir = fileURLToPath(new URL('../storage/mail-preview', import.meta.url));
const brand = (lang) => ({
  name: 'Elora',
  accent: '#603547',
  logo: null,
  email: 'help@example.com',
  phone: '01711-000000',
  footerNote: 'Elora, Dhanmondi, Dhaka',
  lang,
});

await mkdir(dir, { recursive: true });
const links = [];
for (const [code, name] of Object.entries(PREVIEWS)) {
  for (const lang of ['en', 'bn']) {
    const { subject, html, text } = samplePreview(code, brand(lang));
    await writeFile(join(dir, `${code}.${lang}.html`), html, 'utf8');
    await writeFile(join(dir, `${code}.${lang}.txt`), `${subject}\n\n${text}\n`, 'utf8');
    links.push(`<li><a href="${code}.${lang}.html">${name} (${lang})</a></li>`);
  }
}
await writeFile(
  join(dir, 'index.html'),
  `<!doctype html><meta charset="utf-8"><title>Email previews</title><ul>${links.join('')}</ul>`,
  'utf8',
);
console.log(`${links.length} previews written. Open ${join(dir, 'index.html')}`);
