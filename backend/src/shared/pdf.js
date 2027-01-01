/**
 * Minimal, zero-dependency PDF 1.4 generator for A4 invoices and 80mm thermal receipts.
 * Generates valid, downloadable binary PDF buffers with crisp typography and tabular layout.
 */

function escapePdfText(text) {
  return String(text ?? '')
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Builds a single-page PDF document from positioned drawing commands.
 * @param {{ width: number, height: number, commands: string[] }} page
 * @returns {Buffer}
 */
function buildPdf({ width, height, commands }) {
  const stream = commands.join('\n');
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'ascii'));
    out += obj;
  }
  const xrefPos = Buffer.byteLength(out, 'ascii');
  out += `xref\n0 ${objects.length + 1}\n`;
  out += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'ascii');
}

/**
 * Generates an A4 or 80mm thermal PDF invoice Buffer from normalized invoice data.
 * @param {object} data
 * @param {'a4'|'thermal'} [format='a4']
 */
export function renderInvoicePdf(data, format = 'a4') {
  const isThermal = format === 'thermal';
  const width = isThermal ? 226 : 595; // 80mm vs A4 width in pt
  // A long order gets a taller page instead of losing its last lines and the total.
  const lines = data.items?.length ?? 0;
  const baseHeight = isThermal ? 380 + lines * 28 : 420 + lines * 16;
  const height = Math.max(baseHeight, isThermal ? 420 : 842);
  const margin = isThermal ? 14 : 44;
  const commands = [];

  let y = height - (isThermal ? 24 : 50);
  const text = (str, x, yPos, size = 10, bold = false) => {
    commands.push(
      `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${yPos} Td (${escapePdfText(str)}) Tj ET`,
    );
  };
  const rule = (yPos) => {
    commands.push(`0.8 w ${margin} ${yPos} m ${width - margin} ${yPos} l S`);
  };

  // Header
  text(data.businessName || 'NexOps Store', margin, y, isThermal ? 12 : 18, true);
  y -= isThermal ? 14 : 20;
  if (data.businessContact) {
    text(data.businessContact, margin, y, isThermal ? 8 : 9, false);
    y -= isThermal ? 12 : 16;
  }
  text(
    `INVOICE ${data.invoiceNumber}  |  ORDER ${data.orderNumber}`,
    margin,
    y,
    isThermal ? 8 : 10,
    true,
  );
  y -= 13;
  text(
    `Date: ${data.issuedAt}  |  Status: ${data.status}  |  Payment: ${data.paymentMethod} (${data.paymentStatus})`,
    margin,
    y,
    isThermal ? 7 : 9,
    false,
  );
  y -= 10;
  rule(y);
  y -= 16;

  // Customer block
  text('Bill / Ship To:', margin, y, isThermal ? 8 : 10, true);
  y -= 12;
  text(data.customerName || 'Customer', margin, y, isThermal ? 8 : 10, false);
  y -= 12;
  if (data.customerPhone) {
    text(`Phone: ${data.customerPhone}`, margin, y, isThermal ? 7 : 9, false);
    y -= 11;
  }
  if (data.shippingAddress) {
    text(data.shippingAddress.slice(0, isThermal ? 36 : 80), margin, y, isThermal ? 7 : 9, false);
    y -= 14;
  }
  rule(y);
  y -= 16;

  // Items header
  if (isThermal) {
    text('Item / Qty', margin, y, 8, true);
    text('Total', width - margin - 42, y, 8, true);
  } else {
    text('Item', margin, y, 9, true);
    text('Qty', 340, y, 9, true);
    text('Unit Price', 395, y, 9, true);
    text('Line Total', 480, y, 9, true);
  }
  y -= 8;
  rule(y);
  y -= 14;

  for (const item of data.items ?? []) {
    const variantSuffix = item.variantLabel ? ` (${item.variantLabel})` : '';
    const title = `${item.productName}${variantSuffix}`;
    if (isThermal) {
      text(title.slice(0, 32), margin, y, 8, false);
      y -= 10;
      text(`${item.quantity} x ${item.unitPrice} ${data.currency}`, margin + 4, y, 7, false);
      text(`${item.lineTotal}`, width - margin - 42, y, 8, false);
      y -= 13;
    } else {
      text(title.slice(0, 48), margin, y, 9, false);
      text(String(item.quantity), 340, y, 9, false);
      text(`${item.unitPrice} ${data.currency}`, 395, y, 9, false);
      text(`${item.lineTotal} ${data.currency}`, 480, y, 9, false);
      y -= 16;
    }
  }

  y -= 4;
  rule(y);
  y -= 16;

  const summaryX = isThermal ? margin : 350;
  const valX = isThermal ? width - margin - 54 : 480;
  const row = (label, val, bold = false) => {
    text(label, summaryX, y, isThermal ? 8 : 10, bold);
    text(`${val} ${data.currency}`, valX, y, isThermal ? 8 : 10, bold);
    y -= isThermal ? 12 : 15;
  };

  row('Subtotal:', data.subtotal);
  if (Number(data.discount) > 0) row('Discount:', `-${data.discount}`);
  if (Number(data.deliveryFee) > 0) row('Delivery:', data.deliveryFee);
  if (Number(data.taxAmount) > 0) row('Tax:', data.taxAmount);
  row('Total:', data.total, true);
  row('Paid:', data.amountPaid);
  row('Balance Due:', data.outstandingBalance, true);

  y -= 12;
  text('Thank you for your business - Powered by NexOps AI', margin, Math.max(y, 20), 7, false);

  return buildPdf({ width, height, commands });
}
