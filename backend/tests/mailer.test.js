import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMailer, createMemoryMailer } from '../src/shared/mail/mailer.js';
import { renderEmail } from '../src/modules/email/layout.js';
import { CHOICES, choiceFor, priorityOf } from '../src/modules/email/emailEvents.js';
import { PREVIEWS, samplePreview } from '../src/modules/email/samples.js';
import { EDITABLE, builtInText, emailMoney } from '../src/modules/email/templates.js';

// The local outbox, message safety and templates. Gmail is tested in gmail.test.js.

const mail = { from: 'store@example.test', fromName: 'NexOps AI' };
const message = {
  to: 'buyer@example.test',
  subject: 'Hello',
  text: 'Plain',
  html: '<p>Rich</p>',
  replyTo: 'help@example.test',
  fromName: 'Elora',
};

describe('message safety', () => {
  it.each([
    [{ to: 'a@example.test\r\nBcc: b@example.test' }],
    [{ to: 'a@example.test, b@example.test' }],
    [{ to: 'Name <a@example.test>' }],
    [{ replyTo: 'a@example.test\nBcc: b@example.test' }],
    [{ subject: 'Hi\r\nBcc: b@example.test' }],
    [{ fromName: 'Shop\nBcc: b@example.test' }],
  ])('refuses %o', async (over) => {
    const mailer = createMemoryMailer();
    await expect(mailer.send({ ...message, ...over })).rejects.toMatchObject({ retryable: false });
    expect(mailer.messages).toEqual([]);
  });

  it('writes both versions to the local outbox, once for each id', async () => {
    const outboxDir = await mkdtemp(join(tmpdir(), 'nexops-mail-'));
    const mailer = createMailer({ ...mail, transport: 'outbox', outboxDir });
    const same = { ...message, id: 'order-1', date: new Date(0) };
    await mailer.send(same);
    await mailer.send(same);
    const files = await readdir(outboxDir);
    expect(files).toHaveLength(1);
    const eml = await readFile(join(outboxDir, files[0]), 'utf8');
    expect(eml).toContain('multipart/alternative');
    expect(eml).toContain('Reply-To: help@example.test');
    expect(eml).toMatch(/Plain[\s\S]*<p>Rich<\/p>/);
    await rm(outboxDir, { recursive: true });
  });

  it('keeps an attached invoice in the local outbox', async () => {
    const outboxDir = await mkdtemp(join(tmpdir(), 'nexops-mail-'));
    const content = Buffer.from('%PDF-1.4 test');
    await createMailer({ ...mail, transport: 'outbox', outboxDir }).send({
      ...message,
      attachments: [{ filename: 'Invoice-1.pdf', contentType: 'application/pdf', content }],
    });
    const [file] = await readdir(outboxDir);
    const eml = await readFile(join(outboxDir, file), 'utf8');
    expect(eml).toContain('multipart/mixed');
    expect(eml).toContain('filename="Invoice-1.pdf"');
    expect(eml).toContain(content.toString('base64'));
    await rm(outboxDir, { recursive: true });
  });

  it('escapes what people typed and links only to web addresses', () => {
    const { html } = renderEmail({
      lang: 'en',
      subject: '<b>x</b>',
      heading: '<script>alert(1)</script>',
      brand: {
        name: '"><img src=x>',
        accent: 'red;background:url(x)',
        logo: 'javascript:alert(1)',
      },
      blocks: [
        { type: 'text', text: '<a href="https://evil.test">x</a>' },
        { type: 'button', label: 'Go', url: 'javascript:alert(1)' },
      ],
      footer: ['<i>f</i>'],
    });
    expect(html).not.toMatch(/<script|<img src=x|javascript:|<a href|<i>f|url\(x\)/);
  });
});

describe('templates', () => {
  const brand = {
    name: 'Elora',
    accent: '#603547',
    logo: null,
    email: 'help@elora.test',
    phone: null,
  };

  it.each(Object.keys(PREVIEWS))(
    '%s has a subject, both versions and one button at most',
    (name) => {
      for (const lang of ['en', 'bn']) {
        const mailed = samplePreview(name, { ...brand, lang });
        expect(mailed.subject.length).toBeGreaterThan(5);
        expect(mailed.text.length).toBeGreaterThan(40);
        expect(mailed.html).toContain('<!doctype html>');
        expect(mailed.html.match(/<a /g)?.length ?? 0).toBeLessThanOrEqual(1);
        for (const part of [mailed.subject, mailed.html, mailed.text])
          expect(part).not.toMatch(/undefined|null|NaN|\{\w+\}|\[object/);
        if (lang === 'bn' && !name.startsWith('owner_'))
          expect(mailed.text).toMatch(/[\u0980-\u09ff]/);
      }
    },
  );

  it('keeps receipt and confirmation apart, and shows the whole price', () => {
    const received = samplePreview('received', { ...brand, lang: 'en' });
    expect(received.subject).toBe('We received your order – #NX-SAMPLE1234');
    expect(received.text).toContain('not a confirmation yet');
    const confirmed = samplePreview('confirmed', { ...brand, lang: 'en' });
    expect(confirmed.subject).toBe('Your order has been confirmed – #NX-SAMPLE1234');
    for (const part of ['৳4,100', '−৳200', '৳80', '৳3,980', 'bKash', 'Verified', 'Track order'])
      expect(confirmed.text).toContain(part);
    expect(emailMoney('1080.5', 'BDT', 'en')).toBe('৳1,080.50');
    expect(emailMoney('1080.00', 'BDT', 'bn')).toBe('৳১,০৮০');
  });

  it('uses the owner’s words in one language only, and keeps the fixed parts', () => {
    const texts = {
      confirmed: { en: { subject: 'Yay {number}', message: 'Dear {name},\n<b>thanks</b>' } },
    };
    const own = samplePreview('confirmed', { ...brand, lang: 'en', texts });
    expect(own.subject).toBe('Yay NX-SAMPLE1234');
    expect(own.html).toContain('Dear Nusrat Jahan,<br>&lt;b&gt;thanks&lt;/b&gt;');
    expect(own.text).toContain('Your order is confirmed');
    expect(own.text).toContain('৳3,980');
    const bangla = samplePreview('confirmed', { ...brand, lang: 'bn', texts });
    expect(bangla.subject).toContain('নিশ্চিত হয়েছে');
  });

  it('asks for a review once the order has arrived, and not before', () => {
    for (const name of ['delivered', 'collected'])
      expect(samplePreview(name, { ...brand, lang: 'en' }).text).toContain('Review your items: ');
    expect(samplePreview('shipped', { ...brand, lang: 'en' }).text).not.toContain('Review');
  });

  it('can preview every editable email, and its built-in words use only known fields', () => {
    for (const [code, { fields }] of Object.entries(EDITABLE)) {
      expect(PREVIEWS).toHaveProperty(code);
      for (const lang of ['en', 'bn'])
        for (const value of Object.values(builtInText(code, lang)))
          for (const [, field] of value.matchAll(/\{(\w+)\}/g)) expect(fields).toContain(field);
    }
  });

  it('never lets a store turn off security emails, and sends them first', () => {
    for (const key of ['staff:reset', 'account:reset', 'account:password_changed', 'notify:verify'])
      expect(choiceFor(key)).toBeNull();
    for (const key of Object.keys(CHOICES)) expect(typeof CHOICES[key]).toBe('boolean');
    const order = [
      'staff:reset',
      'account:verify',
      'placed',
      'payment:1:rejected',
      'status:shipped',
    ];
    const ranks = [...order, 'contact:owner', 'owner:stock'].map(priorityOf);
    expect(ranks).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
