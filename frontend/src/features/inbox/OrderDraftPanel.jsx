import { Check, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { apiRequest } from '../../lib/apiClient.js';
import { formatBDT } from '../../shared/lib/format.js';
import { Badge } from '../../shared/ui/Badge.jsx';
import { Button } from '../../shared/ui/Button.jsx';
import { Card } from '../../shared/ui/Card.jsx';
import { useToast } from '../../shared/ui/Toast.jsx';
import { describeAuthError } from '../auth/authErrors.js';

/**
 * Contextual AI-Assisted Messenger Order Draft Panel (Phase 06 Flagship).
 * Staff review, edit, and explicitly confirm before any order is created.
 */
export function OrderDraftPanel({ businessId, conversationId }) {
  const { toast } = useToast();
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);

  const extract = async () => {
    setBusy(true);
    try {
      const res = await apiRequest(
        `/businesses/${businessId}/conversations/${conversationId}/order-draft`,
        { method: 'POST', body: {} },
      );
      setDraft(res.draft);
    } catch (err) {
      toast({ title: describeAuthError(err).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const confirmOrder = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const res = await apiRequest(`/businesses/${businessId}/order-drafts/${draft.id}/confirm`, {
        method: 'POST',
        body: {},
      });
      toast({
        title: 'Order created from draft',
        body: `Order #${res.orderId} confirmed and stock updated.`,
      });
      setDraft(null);
    } catch (err) {
      toast({ title: describeAuthError(err).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      await apiRequest(`/businesses/${businessId}/order-drafts/${draft.id}/discard`, {
        method: 'POST',
        body: {},
      });
      setDraft(null);
      toast({ title: 'Order draft discarded' });
    } catch (err) {
      toast({ title: describeAuthError(err).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold">AI Order Draft</h3>
          <p className="text-[12px] text-muted">
            Extracts customer & product details for human approval.
          </p>
        </div>
        <Button size="xs" variant="primary" icon={<Sparkles />} loading={busy} onClick={extract}>
          Extract draft
        </Button>
      </div>

      {draft && (
        <div className="mt-3 space-y-3 border-t border-line pt-3 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="primary">{draft.detectedIntent}</Badge>
            <Badge>{Math.round(draft.confidence * 100)}% confidence</Badge>
            <Badge>{draft.paymentMethod}</Badge>
          </div>

          <div className="grid gap-1 text-[12px]">
            <div>
              <span className="text-muted">Customer:</span> {draft.customerName || 'Missing'}
            </div>
            <div>
              <span className="text-muted">Phone:</span> {draft.customerPhone || 'Missing'}
            </div>
            <div>
              <span className="text-muted">Address:</span> {draft.deliveryAddress || 'Missing'}
            </div>
          </div>

          {draft.items.length > 0 && (
            <div className="rounded-ui border border-line bg-bg p-2.5 text-[12px]">
              {draft.items.map((item, idx) => (
                <div key={idx} className="flex items-center justify-between">
                  <span>
                    {item.productName} × {item.quantity}
                  </span>
                  <span className="font-medium">{formatBDT(item.unitPrice)}</span>
                </div>
              ))}
              <div className="mt-1.5 flex justify-between border-t border-line pt-1.5 font-semibold">
                <span>Estimated total (incl. delivery)</span>
                <span>{formatBDT(draft.total)}</span>
              </div>
            </div>
          )}

          {draft.missingFields.length > 0 && (
            <div className="rounded-ui border border-warning/40 bg-warning/10 p-2 text-[12px]">
              Missing: {draft.missingFields.join(', ')}
            </div>
          )}

          {draft.uncertaintyNotes.map((note, idx) => (
            <p key={idx} className="text-[12px] text-muted">
              • {note}
            </p>
          ))}

          <div className="flex flex-wrap justify-end gap-2">
            <Button size="xs" icon={<Trash2 />} disabled={busy} onClick={discard}>
              Discard
            </Button>
            <Button
              size="xs"
              variant="primary"
              icon={<Check />}
              disabled={busy || draft.missingFields.length > 0}
              onClick={confirmOrder}
            >
              Confirm order
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
