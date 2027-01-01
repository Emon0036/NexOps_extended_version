import { Barcode, Copy, Package } from 'lucide-react';
import { useState } from 'react';
import { useBusiness } from '../../app/businessContext.js';
import { describeAuthError } from '../auth/authErrors.js';
import {
  createProduct,
  duplicateProduct,
  listProducts,
  updateProduct,
} from '../operations/operationsApi.js';
import { useResource } from '../../shared/lib/useResource.js';
import { formatBDT } from '../../shared/lib/format.js';
import { Badge } from '../../shared/ui/Badge.jsx';
import { Button } from '../../shared/ui/Button.jsx';
import { Card } from '../../shared/ui/Card.jsx';
import { Modal } from '../../shared/ui/Dialog.jsx';
import { Pagination } from '../../shared/ui/Pagination.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../shared/ui/states.jsx';
import { td, th, tr } from '../../shared/ui/table.js';
import { useToast } from '../../shared/ui/Toast.jsx';
import { ProductLabelModal } from './ProductToolsModal.jsx';

/** Archive or Restore: both only change the status, through the normal product update. */
const STATUS_CHANGES = {
  archive: {
    status: 'archived',
    label: 'Archive',
    title: 'Archive product',
    desc: (name) => `${name} can no longer be sold and leaves your online store.`,
    body: 'Its details, stock, images, variants and prices are kept. You can restore it at any time.',
    done: 'Product archived',
  },
  restore: {
    status: 'active',
    label: 'Restore',
    title: 'Restore product',
    desc: (name) => `${name} becomes active and can be sold again.`,
    body: 'Its details, stock, images, variants and prices stay as they were. If it was shown in your online store before, it appears there again.',
    done: 'Product restored',
  },
};

function StatusDialog({ request, pending, onClose, onConfirm }) {
  const change = request && STATUS_CHANGES[request.action];
  return (
    <Modal
      open={Boolean(request)}
      onClose={onClose}
      title={change?.title ?? ''}
      desc={change?.desc(request.product.name)}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant={request?.action === 'archive' ? 'danger' : 'primary'}
            loading={pending}
            onClick={onConfirm}
          >
            {change?.label}
          </Button>
        </>
      }
    >
      <p className="text-[13px] text-muted">{change?.body}</p>
    </Modal>
  );
}

/** The catalog. `adding` opens the form above the list. */
export function ProductList({ adding, onAdded, reloadKey = 0 }) {
  const { business, role } = useBusiness();
  const { toast } = useToast();
  const [page, setPage] = useState(1);
  const [labelId, setLabelId] = useState(null);
  const resource = useResource(`products:${business.id}:${page}:${reloadKey}`, (signal) =>
    listProducts(business.id, signal, page),
  );
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: '', sku: '', category: '', price: '', stockQty: '0' });
  const canWrite = ['owner', 'manager'].includes(role);
  const duplicate = async (p) => {
    try {
      const res = await duplicateProduct(business.id, p.id);
      toast({ title: 'Product duplicated', body: res.product?.name ?? p.name });
      resource.reload();
    } catch (error) {
      toast({ title: describeAuthError(error).message, tone: 'error' });
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await createProduct(business.id, {
        ...form,
        price: form.price,
        stockQty: Number(form.stockQty || 0),
        category: form.category || null,
      });
      onAdded();
      setForm({ name: '', sku: '', category: '', price: '', stockQty: '0' });
      resource.reload();
    } finally {
      setSaving(false);
    }
  };
  const [request, setRequest] = useState(null);
  const [changing, setChanging] = useState(false);
  const changeStatus = async () => {
    const { product, action } = request;
    const { status, done } = STATUS_CHANGES[action];
    setChanging(true);
    try {
      await updateProduct(business.id, product.id, { status });
      setRequest(null);
      toast({ title: done, body: product.name });
      resource.reload();
    } catch (error) {
      toast({ title: describeAuthError(error).message, tone: 'error' });
    } finally {
      setChanging(false);
    }
  };
  return (
    <>
      {adding && (
        <Card className="mb-4 p-5">
          <form onSubmit={submit} className="grid gap-3 md:grid-cols-5">
            <input
              aria-label="Product name"
              required
              maxLength={160}
              className="rounded-ui border border-line px-3 py-2"
              placeholder="Product name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <input
              aria-label="SKU"
              required
              maxLength={80}
              className="rounded-ui border border-line px-3 py-2"
              placeholder="SKU"
              value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value })}
            />
            <input
              aria-label="Category"
              maxLength={80}
              className="rounded-ui border border-line px-3 py-2"
              placeholder="Category"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            />
            <input
              aria-label="Price"
              required
              inputMode="decimal"
              className="rounded-ui border border-line px-3 py-2"
              placeholder="Price"
              value={form.price}
              onChange={(e) => setForm({ ...form, price: e.target.value })}
            />
            <div className="flex gap-2">
              <input
                aria-label="Initial stock"
                type="number"
                min="0"
                className="min-w-0 flex-1 rounded-ui border border-line px-3 py-2"
                value={form.stockQty}
                onChange={(e) => setForm({ ...form, stockQty: e.target.value })}
              />
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving' : 'Save'}
              </Button>
            </div>
          </form>
        </Card>
      )}
      {resource.status === 'loading' && (
        <Card>
          <Skeleton className="m-5 h-48" />
        </Card>
      )}
      {resource.status === 'error' && (
        <Card>
          <ErrorState
            body="Products couldn't be loaded."
            action={<Button onClick={resource.reload}>Try again</Button>}
          />
        </Card>
      )}
      {resource.status === 'ready' && resource.data.items.length === 0 && (
        <Card>
          <EmptyState
            icon={<Package />}
            title="No products yet"
            body="Add your first product to start tracking catalog and stock."
          />
        </Card>
      )}
      {resource.status === 'ready' && resource.data.items.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>Product</th>
                  <th className={th}>SKU</th>
                  <th className={th}>Category</th>
                  <th className={th}>Stock</th>
                  <th className={th}>Price</th>
                  <th className={th}>Status</th>
                  {canWrite && (
                    <th className={th}>
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {resource.data.items.map((p) => (
                  <tr key={p.id} className={tr}>
                    <td className={td}>
                      <span className="font-medium">{p.name}</span>
                    </td>
                    <td className={td}>{p.sku}</td>
                    <td className={td}>{p.category || '—'}</td>
                    <td className={td}>{p.stockQty}</td>
                    <td className={td}>{formatBDT(p.price)}</td>
                    <td className={td}>
                      <Badge>{p.status}</Badge>
                    </td>
                    {canWrite && (
                      <td className={td}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            size="xs"
                            icon={<Barcode />}
                            aria-label={`Barcode label for ${p.name}`}
                            onClick={() => setLabelId(p.id)}
                          >
                            Label
                          </Button>
                          <Button
                            size="xs"
                            icon={<Copy />}
                            aria-label={`Duplicate ${p.name}`}
                            onClick={() => duplicate(p)}
                          >
                            Copy
                          </Button>
                          {p.status === 'archived' ? (
                            <Button
                              size="xs"
                              aria-label={`Restore ${p.name}`}
                              onClick={() => setRequest({ product: p, action: 'restore' })}
                            >
                              Restore
                            </Button>
                          ) : (
                            <Button
                              size="xs"
                              aria-label={`Archive ${p.name}`}
                              onClick={() => setRequest({ product: p, action: 'archive' })}
                            >
                              Archive
                            </Button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {resource.data.total > resource.data.pageSize && (
            <Pagination
              page={page}
              pageSize={resource.data.pageSize}
              total={resource.data.total}
              onPage={setPage}
              noun="products"
            />
          )}
        </Card>
      )}
      <StatusDialog
        request={request}
        pending={changing}
        onClose={() => setRequest(null)}
        onConfirm={changeStatus}
      />
      <ProductLabelModal
        productId={labelId}
        businessId={business.id}
        onClose={() => setLabelId(null)}
      />
    </>
  );
}
