import { mkdir, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createGmailSender, encodeHeaderWord, sanitizeFilename, wrapBase64 } from './gmail.js';

/**
 * The one place email leaves NexOps. Messages are built by the caller from fixed templates.
 * Transports:
 *
 * - gmail:    live delivery through the Gmail API (needs GMAIL_* and MAIL_FROM).
 * - outbox:   the local mail catcher. Each message becomes an RFC 5322 .eml file in
 *             MAIL_OUTBOX_DIR (git-ignored), which any mail client can open. Refused in production.
 * - disabled: nothing is sent. Registration still works; verification and recovery emails are
 *             skipped and the server logs only that delivery is off.
 * - memory:   tests only (createMemoryMailer): messages are kept in an array.
 *
 * Message bodies carry single-use links, so they are never logged.
 *
 * @typedef {{ to: string, subject: string, text: string, html?: string, replyTo?: string,
 *   fromName?: string, tag?: string, id?: string, date?: Date,
 *   attachments?: Array<{ filename: string, contentType: string, content: Buffer }> }} MailMessage
 *   `id` marks a message that may be sent again after a crash; the copy carries the same id.
 * @typedef {{ transport: string, enabled: boolean,
 *   send: (message: MailMessage) => Promise<{ messageId: string | null } | void> }} Mailer
 */

// eslint-disable-next-line no-control-regex -- finding control characters is the point
const HEADER_UNSAFE = /[\u0000-\u001f\u007f]/;
/** One plain address: no display name, list, comment or line break can be smuggled in. */
const ADDRESS = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+$/;

/** Refuses a message whose headers could be extended or sent to someone else. */
function checkMessage(message) {
  for (const address of [message.to, ...(message.replyTo ? [message.replyTo] : [])])
    if (typeof address !== 'string' || address.length > 254 || !ADDRESS.test(address))
      throw Object.assign(new Error('Mail address is not valid'), {
        code: 'MAIL_BAD_ADDRESS',
        retryable: false,
      });
  for (const value of [message.subject, message.fromName ?? ''])
    if (HEADER_UNSAFE.test(value))
      throw Object.assign(new Error('Mail header contains a line break'), {
        code: 'MAIL_BAD_HEADER',
        retryable: false,
      });
}

const crlf = (text) => text.replace(/\r?\n/g, '\r\n');

/** @param {MailMessage} message @param {{ from: string, fromName: string }} mail */
function toEml(message, mail) {
  const head = [
    `From: ${encodeHeaderWord(message.fromName ?? mail.fromName)} <${mail.from}>`,
    `To: ${message.to}`,
    ...(message.replyTo ? [`Reply-To: ${message.replyTo}`] : []),
    `Subject: ${encodeHeaderWord(message.subject)}`,
    `Date: ${(message.date ?? new Date()).toUTCString()}`,
    ...(message.id ? [`Message-ID: <${message.id}@nexops.local>`] : []),
    'MIME-Version: 1.0',
  ];
  const part = (type, body) => [
    `Content-Type: ${type}; charset=utf-8`,
    'Content-Transfer-Encoding: 8bit',
    '',
    crlf(body),
    '',
  ];
  const multipart = (kind, parts) => {
    const boundary = `nexops-${randomBytes(12).toString('hex')}`;
    return [
      `Content-Type: multipart/${kind}; boundary="${boundary}"`,
      '',
      ...parts.flatMap((lines) => [`--${boundary}`, ...lines]),
      `--${boundary}--`,
      '',
    ];
  };
  const plain = part('text/plain', message.text);
  const body = message.html
    ? multipart('alternative', [plain, part('text/html', message.html)])
    : plain;
  const files = (message.attachments ?? []).map((file) => [
    `Content-Type: ${file.contentType}; name="${sanitizeFilename(file.filename)}"`,
    `Content-Disposition: attachment; filename="${sanitizeFilename(file.filename)}"`,
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(file.content),
    '',
  ]);
  return [...head, ...(files.length ? multipart('mixed', [body, ...files]) : body)].join('\r\n');
}

/**
 * @param {import('../../config/env.js').MailConfig} mail
 * @param {import('pino').Logger} [logger]
 * @param {{ fetch?: typeof fetch, timeoutMs?: number }} [options]  Tests replace fetch.
 * @returns {Mailer}
 */
export function createMailer(mail, logger, options) {
  if (mail.transport === 'gmail') {
    const gmail = createGmailSender(mail, options);
    return {
      transport: 'gmail',
      enabled: true,
      status: gmail.status,
      async send(message) {
        checkMessage(message);
        return gmail.send(message);
      },
    };
  }
  if (mail.transport === 'outbox') {
    return {
      transport: 'outbox',
      enabled: true,
      async send(message) {
        checkMessage(message);
        await mkdir(mail.outboxDir, { recursive: true });
        const at = (message.date ?? new Date()).toISOString().replace(/[:.]/g, '-');
        const name = `${at}-${message.id ?? randomBytes(4).toString('hex')}.eml`;
        try {
          await writeFile(join(mail.outboxDir, name), toEml(message, mail), { flag: 'wx' });
        } catch (error) {
          // The same message was already delivered before a crash.
          if (!(message.id && error?.code === 'EEXIST')) throw error;
        }
        return { messageId: null };
      },
    };
  }
  return {
    transport: 'disabled',
    enabled: false,
    async send() {
      logger?.info('email skipped: MAIL_TRANSPORT is disabled');
    },
  };
}

/** A mailer that keeps messages in memory. Tests only. */
export function createMemoryMailer() {
  /** @type {MailMessage[]} */
  const messages = [];
  return {
    transport: 'memory',
    enabled: true,
    messages,
    async send(message) {
      checkMessage(message);
      messages.push({ ...message });
      return { messageId: `memory-${messages.length}` };
    },
  };
}
