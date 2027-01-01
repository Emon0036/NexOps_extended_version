import { Copy, Layers, Printer, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { describeAuthError } from '../auth/authErrors.js';
import {
  generateVariantMatrix,
  getProductLabel,
  importProductsCsv,
} from '../operations/operationsApi.js';
import { formatBDT } from '../../shared/lib/format.js';
import { Button } from '../../shared/ui/Button.jsx';
import { Modal } from '../../shared/ui/Dialog.jsx';
import { useToast } from '../../shared/ui/Toast.jsx';

export function VariantMatrixModal({ open, onClose, businessId, onCreated }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    familyName: '',
    skuPrefix: '',
    category: '',
    price: '',
    cost: '',
    stockQty: '10',
    option1Name: 'Size',
    option1Values: 'S, M, L, XL',
    option2Name: 'Color',
    option2Values: 'Black, White',
  });

  const submit = async (e) => {
    e.preventDefault();
    const options = [
      {
        name: form.option1Name.trim(),
        values: form.option1Values
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean),
      },
    ];
    if (form.option2Name.trim() && form.option2Values.trim()) {
      options.push({
        name: form.option2Name.trim(),
        values: form.option2Values
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean),
      });
    }
    setSaving(true);
    try {
      const res = await generateVariantMatrix(businessId, {
        familyName: form.familyName.trim(),
        skuPrefix: form.skuPrefix.trim(),
        category: form.category.trim() || null,
        price: form.price,
        cost: form.cost || null,
        stockQty: Number(form.stockQty || 0),
        options,
      });
      toast({
        title: `Created ${res.variants.length} variants`,
        body: res.familyName,
      });
      onCreated();
      onClose();
    } catch (error) {
      toast({ title: describeAuthError(error).message, tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Generate product variants" size="md">
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[12px] font-medium text-muted">
            Product family name
            <input
              required
              className="mt-1 w-full rounded-ui border border-line bg-surface px-3 py-2 text-[13px] text-ink"
              placeholder="Cotton Crew T-Shirt"
              value={form.familyName}
              onChange={(e) => setForm({ ...form, familyName: e.target.value })}
            />
          </label>
          <label className="block text-[12px] font-medium text-muted">
            SKU prefix
            <input
              required
              className="mt-1 w-full rounded-ui border border-line bg-surface px-3 py-2 text-[13px] text-ink"
              placeholder="TSHIRT"
              value={form.skuPrefix}
              onChange={(e) => setForm({ ...form, skuPrefix: e.target.value })}
            />
          </label>
          <label className="block text-[12px] font-medium text-muted">
            Price (BDT)
            <input
              required
              inputMode="decimal"
              className="mt-1 w-full rounded-ui border border-line bg-surface px-3 py-2 text-[13px] text-ink"
              placeholder="850"
              value={form.price}
              onChange={(e) => setForm({ ...form, price: e.target.value })}
            />
          </label>
          <label className="block text-[12px] font-medium text-muted">
            Initial stock per variant
            <input
              type="number"
              min="0"
              className="mt-1 w-full rounded-ui border border-line bg-surface px-3 py-2 text-[13px] text-ink"
              value={form.stockQty}
              onChange={(e) => setForm({ ...form, stockQty: e.target.value })}
            />
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[12px] font-medium text-muted">
            Option 1 (e.g. Size / Volume)
            <input
              required
              className="mt-1 w-full rounded-ui border border-line bg-surface px-3 py-2 text-[13px] text-ink"
              value={form.option1Name}
              onChange={(e) => setForm({ ...form, option1Name: e.target.value })}
            />
          </label>
          <label className="block text-[12px] font-medium text-muted">
            Values (comma-separated)
            <input
              required
              className="mt-1 w-full rounded-ui border border-line bg-surface px-3 py-2 text-[13px] text-ink"
              value={form.option1Values}
              onChange={(e) => setForm({ ...form, option1Values: e.target.value })}
            />
          </label>
          <label className="block text-[12px] font-medium text-muted">
            Option 2 (optional, e.g. Color / Type)
            <input
              className="mt-1 w-full rounded-ui border border-line bg-surface px-3 py-2 text-[13px] text-ink"
              value={form.option2Name}
              onChange={(e) => setForm({ ...form, option2Name: e.target.value })}
            />
          </label>
          <label className="block text-[12px] font-medium text-muted">
            Values (comma-separated)
            <input
              className="mt-1 w-full rounded-ui border border-line bg-surface px-3 py-2 text-[13px] text-ink"
              value={form.option2Values}
              onChange={(e) => setForm({ ...form, option2Values: e.target.value })}
            />
          </label>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" icon={<Layers />} loading={saving}>
            Generate variants
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function CsvImportModal({ open, onClose, businessId, onImported }) {
  const { toast } = useToast();
  const [csv, setCsv] = useState('sku,name,category,price,cost,stock_qty,low_stock_at\n');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await importProductsCsv(businessId, csv);
      setResult(res);
      toast({
        title: 'CSV import finished',
        body: `${res.created} created, ${res.updated} updated.`,
      });
      onImported();
    } catch (error) {
      toast({ title: describeAuthError(error).message, tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Import products from CSV" size="md">
      <form onSubmit={submit} className="space-y-3">
        <p className="text-[12px] text-muted">
          Paste CSV rows with headers: <code>sku,name,category,price,cost,stock_qty</code>. Existing
          SKUs are updated; new SKUs are created (up to 500 rows).
        </p>
        <textarea
          rows={7}
          className="w-full rounded-ui border border-line bg-surface p-3 font-mono text-[12px] text-ink"
          value={csv}
          onChange={(e) => setCsv(e.target.value)}
        />
        {result && (
          <div className="rounded-ui border border-line bg-bg p-3 text-[12px]">
            <p className="font-medium">
              Created: {result.created} · Updated: {result.updated} · Errors: {result.errors.length}
            </p>
            {result.errors.slice(0, 5).map((err) => (
              <p key={err.row} className="text-danger">
                Row {err.row}: {err.message}
              </p>
            ))}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" variant="primary" icon={<Upload />} loading={saving}>
            Import CSV
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ProductLabelModal({ productId, businessId, onClose }) {
  const { toast } = useToast();
  const [label, setLabel] = useState(null);
  const loading = Boolean(productId) && label?.productId !== String(productId);

  useEffect(() => {
    if (!productId) return undefined;
    const ctrl = new AbortController();
    getProductLabel(businessId, productId, ctrl.signal)
      .then(setLabel)
      .catch(() => {});
    return () => ctrl.abort();
  }, [businessId, productId]);

  const copyLink = async () => {
    if (!label?.qrUrl) return;
    await navigator.clipboard?.writeText(label.qrUrl);
    toast({ title: 'Storefront product link copied' });
  };

  return (
    <Modal open={Boolean(productId)} onClose={onClose} title="Printable barcode label" size="sm">
      {loading && <p className="text-[13px] text-muted">Loading label…</p>}
      {!loading && label && (
        <div className="space-y-4">
          <div className="rounded-ui border border-line bg-white p-4 text-center text-[#111]">
            <p className="text-[11px] uppercase tracking-wider text-[#555]">{label.businessName}</p>
            <p className="mt-1 text-[14px] font-semibold">{label.name}</p>
            <p className="text-[13px] font-bold">{formatBDT(label.price)}</p>
            {label.barcodeData && (
              <svg
                className="mx-auto mt-2 h-14 w-full max-w-[240px]"
                viewBox={`0 0 ${label.barcodeData.width} ${label.barcodeData.height}`}
                role="img"
                aria-label={`Barcode ${label.barcode}`}
              >
                <rect width="100%" height="100%" fill="#fff" />
                {label.barcodeData.rects.map((r, i) => (
                  <rect key={i} x={r.x} y="4" width={r.w} height="44" fill="#111" />
                ))}
              </svg>
            )}
            <p className="mt-1 font-mono text-[11px] tracking-widest">
              {label.barcode} · {label.sku}
            </p>
          </div>
          {label.qrUrl && (
            <div className="flex items-center justify-between gap-2 rounded-ui border border-line bg-bg px-3 py-2 text-[12px]">
              <span className="truncate text-muted">{label.qrUrl}</span>
              <Button size="xs" icon={<Copy />} onClick={copyLink}>
                Copy link
              </Button>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>Close</Button>
            <Button variant="primary" icon={<Printer />} onClick={() => window.print()}>
              Print label
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
