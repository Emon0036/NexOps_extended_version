import { describe, expect, it } from 'vitest';
import { renderInvoicePdf } from '../src/shared/pdf.js';
import { computeInvoiceAmounts } from '../src/modules/operations/invoice.service.js';

const sampleInvoice = {
  invoiceNumber: 'INV-2027-000042',
  orderNumber: 'NX-0042',
  issuedAt: '2027-01-01',
  businessName: 'Elora Atelier',
  businessContact: '01711000000 | hello@elora.test',
  customerName: 'Rahim Uddin',
  customerPhone: '01712345678',
  shippingAddress: 'Mirpur 10, Dhaka',
  status: 'packed',
  paymentMethod: 'COD',
  paymentStatus: 'pending',
  currency: 'BDT',
  subtotal: '2500.00',
  discount: '100.00',
  deliveryFee: '80.00',
  taxAmount: '0.00',
  total: '2480.00',
  amountPaid: '0.00',
  outstandingBalance: '2480.00',
  items: [
    {
      productName: 'Cotton T-Shirt',
      variantLabel: 'XL / Black',
      quantity: 2,
      unitPrice: '1250.00',
      lineTotal: '2500.00',
    },
  ],
};

describe('PDF invoice rendering', () => {
  it('generates valid A4 and 80mm thermal PDF buffers', () => {
    const a4 = renderInvoicePdf(sampleInvoice, 'a4');
    expect(a4.subarray(0, 8).toString('ascii')).toBe('%PDF-1.4');
    expect(a4.toString('ascii')).toContain('INV-2027-000042');
    expect(a4.toString('ascii')).toContain('2480.00 BDT');
    expect(a4.toString('ascii')).toContain('%%EOF');

    const thermal = renderInvoicePdf(sampleInvoice, 'thermal');
    expect(thermal.subarray(0, 8).toString('ascii')).toBe('%PDF-1.4');
    expect(thermal.toString('ascii')).toContain('/MediaBox [0 0 226');
  });

  it('computes paid and outstanding amounts accurately across states', () => {
    expect(
      computeInvoiceAmounts({
        total: '2480.00',
        refunded_amount: '0.00',
        payment_status: 'pending',
        status: 'packed',
      }),
    ).toEqual({ amountPaid: '0.00', outstandingBalance: '2480.00' });

    expect(
      computeInvoiceAmounts({
        total: '2480.00',
        refunded_amount: '500.00',
        payment_status: 'paid',
        status: 'delivered',
      }),
    ).toEqual({ amountPaid: '1980.00', outstandingBalance: '500.00' });
  });
});
