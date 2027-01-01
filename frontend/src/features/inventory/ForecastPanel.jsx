import { TrendingUp } from 'lucide-react';
import { apiRequest } from '../../lib/apiClient.js';
import { useResource } from '../../shared/lib/useResource.js';
import { Badge } from '../../shared/ui/Badge.jsx';
import { Card } from '../../shared/ui/Card.jsx';
import { Skeleton } from '../../shared/ui/states.jsx';
import { td, th, tr } from '../../shared/ui/table.js';

export function ForecastPanel({ businessId }) {
  const res = useResource(`forecast:${businessId}`, (signal) =>
    apiRequest(`/businesses/${businessId}/inventory/forecast?days=45&limit=15`, { signal }),
  );

  if (res.status === 'loading') {
    return (
      <Card className="mt-4">
        <Skeleton className="m-5 h-32" />
      </Card>
    );
  }
  if (res.status !== 'ready' || !res.data.items.length) return null;

  return (
    <Card className="mt-6 p-5">
      <div className="flex items-center gap-2">
        <TrendingUp className="size-4 text-primary" />
        <h2 className="font-display text-[17px] font-semibold">Demand forecast & reorder guide</h2>
      </div>
      <p className="mt-0.5 text-[12px] text-muted">
        Computed from historical fulfilled sales using chronologically validated models (MA, WMA,
        Exponential Smoothing). Predictions only — never auto-orders inventory.
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className={th}>Product</th>
              <th className={th}>Stock</th>
              <th className={th}>Avg daily demand</th>
              <th className={th}>Days left</th>
              <th className={th}>Suggested reorder</th>
              <th className={th}>Data quality</th>
            </tr>
          </thead>
          <tbody>
            {res.data.items.map((item) => (
              <tr key={item.productId} className={tr}>
                <td className={td}>
                  <div className="font-medium">{item.name}</div>
                  <div className="text-[11px] text-muted">{item.sku}</div>
                </td>
                <td className={td}>{item.stockQty}</td>
                <td className={td}>{item.avgDailyDemand}/day</td>
                <td className={td}>
                  {item.daysOfStockRemaining !== null ? `${item.daysOfStockRemaining}d` : '—'}
                </td>
                <td className={td}>
                  {item.suggestedReorderQty > 0 ? (
                    <Badge tone="warning">+{item.suggestedReorderQty} units</Badge>
                  ) : (
                    <Badge tone="success">Healthy</Badge>
                  )}
                </td>
                <td className={td}>
                  <Badge>{item.dataSufficiency}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
