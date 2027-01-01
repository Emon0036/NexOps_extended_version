/**
 * NexOps AI 3.0 Phase 11: Deterministic Machine Learning Demand Forecasting.
 * Algorithms: Moving Average (MA), Weighted Moving Average (WMA), Simple Exponential Smoothing
 * (SES), and Day-of-Week Seasonal Baseline.
 * Evaluates chronologically with MAE, WAPE, and Forecast Bias (zero data leakage).
 */

export function movingAverage(series, window = 7) {
  if (!series.length) return 0;
  const slice = series.slice(-window);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

export function weightedMovingAverage(series, window = 7) {
  if (!series.length) return 0;
  const slice = series.slice(-window);
  let weighted = 0;
  let totalWeight = 0;
  for (let i = 0; i < slice.length; i += 1) {
    const w = i + 1;
    weighted += slice[i] * w;
    totalWeight += w;
  }
  return totalWeight > 0 ? weighted / totalWeight : 0;
}

export function exponentialSmoothing(series, alpha = 0.3) {
  if (!series.length) return 0;
  let level = series[0];
  for (let i = 1; i < series.length; i += 1) {
    level = alpha * series[i] + (1 - alpha) * level;
  }
  return level;
}

export function seasonalBaseline(series, period = 7) {
  if (series.length < period * 2) return movingAverage(series, period);
  const buckets = Array.from({ length: period }, () => []);
  for (let i = 0; i < series.length; i += 1) {
    buckets[i % period].push(series[i]);
  }
  const avgs = buckets.map((b) => (b.length ? b.reduce((a, c) => a + c, 0) / b.length : 0));
  return avgs.reduce((a, c) => a + c, 0) / avgs.length;
}

/**
 * Chronological walk-forward backtest (no future leakage).
 * Evaluates MAE, WAPE, and Forecast Bias on the trailing holdout window.
 */
export function evaluateForecastModel(series, predictFn, minTrain = 7) {
  if (series.length <= minTrain) return null;
  let absErr = 0;
  let signedErr = 0;
  let actualSum = 0;
  let count = 0;

  for (let t = minTrain; t < series.length; t += 1) {
    const history = series.slice(0, t);
    const pred = Math.max(0, predictFn(history));
    const actual = series[t];
    absErr += Math.abs(actual - pred);
    signedErr += pred - actual;
    actualSum += actual;
    count += 1;
  }

  const mae = count > 0 ? absErr / count : 0;
  const wape = actualSum > 0 ? absErr / actualSum : null;
  const bias = count > 0 ? signedErr / count : 0;
  return {
    mae: Number(mae.toFixed(3)),
    wape: wape !== null ? Number(wape.toFixed(4)) : null,
    bias: Number(bias.toFixed(3)),
    evaluatedDays: count,
  };
}

/**
 * Produces a complete, explainable forecast for one product from its daily demand series.
 * @param {{ productId: string, name: string, sku: string, stockQty: number, lowStockAt: number, leadTimeDays?: number, dailySales: number[] }} input
 */
export function forecastProductDemand({
  productId,
  name,
  sku,
  stockQty,
  lowStockAt,
  leadTimeDays = 7,
  dailySales,
}) {
  const nonZeroDays = dailySales.filter((v) => v > 0).length;
  const totalSold = dailySales.reduce((a, b) => a + b, 0);

  if (dailySales.length < 7 || nonZeroDays < 2) {
    return {
      productId: String(productId),
      name,
      sku,
      stockQty: Number(stockQty),
      lowStockAt: Number(lowStockAt),
      dataSufficiency: 'insufficient',
      reason: 'Need at least 7 days of history with 2+ active sales days for a reliable forecast.',
      avgDailyDemand: Number((totalSold / Math.max(1, dailySales.length)).toFixed(2)),
      daysOfStockRemaining: null,
      reorderPoint: Number(lowStockAt),
      suggestedReorderQty:
        Number(stockQty) <= Number(lowStockAt) ? Math.max(10, Number(lowStockAt) * 2) : 0,
      estimatedStockoutDate: null,
      demandTrend: 'insufficient_data',
      bestModel: null,
      evaluation: null,
    };
  }

  const candidates = [
    { name: 'naive_baseline', fn: (s) => s[s.length - 1] ?? 0 },
    { name: 'moving_average_7d', fn: (s) => movingAverage(s, 7) },
    { name: 'weighted_moving_average_7d', fn: (s) => weightedMovingAverage(s, 7) },
    { name: 'exponential_smoothing', fn: (s) => exponentialSmoothing(s, 0.3) },
    ...(dailySales.length >= 21
      ? [{ name: 'seasonal_weekly', fn: (s) => seasonalBaseline(s, 7) }]
      : []),
  ];

  const scored = candidates
    .map((c) => ({
      name: c.name,
      prediction: c.fn(dailySales),
      metrics: evaluateForecastModel(
        dailySales,
        c.fn,
        Math.min(7, Math.floor(dailySales.length / 2)),
      ),
    }))
    .filter((c) => c.metrics !== null);

  scored.sort((a, b) => a.metrics.mae - b.metrics.mae);
  const best = scored[0] ?? {
    name: 'moving_average_7d',
    prediction: movingAverage(dailySales, 7),
    metrics: null,
  };
  const baseline = scored.find((c) => c.name === 'naive_baseline')?.metrics ?? null;

  const avgDailyDemand = Number(Math.max(0, best.prediction).toFixed(2));
  const daysOfStockRemaining =
    avgDailyDemand > 0 ? Math.floor(Number(stockQty) / avgDailyDemand) : null;
  const safetyStock = Math.max(Number(lowStockAt), Math.ceil(avgDailyDemand * 3));
  const reorderPoint = Math.ceil(avgDailyDemand * leadTimeDays + safetyStock);
  const targetStock = Math.ceil(avgDailyDemand * (leadTimeDays + 14) + safetyStock);
  const suggestedReorderQty =
    Number(stockQty) <= reorderPoint ? Math.max(0, targetStock - Number(stockQty)) : 0;

  let estimatedStockoutDate = null;
  if (daysOfStockRemaining !== null) {
    const d = new Date(Date.now() + daysOfStockRemaining * 86_400_000);
    estimatedStockoutDate = d.toISOString().slice(0, 10);
  }

  // Trend: compare recent 7d vs prior 7d
  const recent7 = movingAverage(dailySales.slice(-7), 7);
  const prior7 = dailySales.length >= 14 ? movingAverage(dailySales.slice(-14, -7), 7) : recent7;
  let demandTrend = 'stable';
  if (prior7 > 0 && recent7 >= prior7 * 1.15) demandTrend = 'rising';
  else if (prior7 > 0 && recent7 <= prior7 * 0.85) demandTrend = 'declining';

  return {
    productId: String(productId),
    name,
    sku,
    stockQty: Number(stockQty),
    lowStockAt: Number(lowStockAt),
    dataSufficiency: dailySales.length >= 28 && nonZeroDays >= 7 ? 'sufficient' : 'limited',
    avgDailyDemand,
    daysOfStockRemaining,
    reorderPoint,
    suggestedReorderQty,
    estimatedStockoutDate,
    demandTrend,
    bestModel: best.name,
    evaluation: best.metrics ? { ...best.metrics, baselineMae: baseline?.mae ?? null } : null,
  };
}

export async function getBusinessForecast(db, membership, { days = 45, limit = 25 } = {}) {
  const { businessId } = membership;
  const lookbackDays = Math.min(Math.max(Number(days) || 45, 14), 180);

  const [products] = await db.execute(
    `SELECT id, name, sku, stock_qty, low_stock_at
     FROM products
     WHERE business_id = ? AND status = 'active'
     ORDER BY stock_qty ASC, id DESC
     LIMIT ?`,
    [businessId, Math.min(Number(limit) || 25, 100)],
  );
  if (!products.length) return { lookbackDays, items: [] };

  const productIds = products.map((p) => p.id);
  const placeholders = productIds.map(() => '?').join(',');
  const [salesRows] = await db.execute(
    `SELECT oi.product_id,
            DATE_FORMAT(DATE_ADD(o.created_at, INTERVAL 6 HOUR), '%Y-%m-%d') AS sale_day,
            SUM(oi.quantity - oi.returned_quantity) AS net_units
     FROM order_items oi
     JOIN orders o ON o.business_id = oi.business_id AND o.id = oi.order_id
     WHERE oi.business_id = ?
       AND oi.product_id IN (${placeholders})
       AND o.is_demo = FALSE
       AND o.status NOT IN ('cancelled', 'returned')
       AND o.payment_status NOT IN ('void', 'refunded')
       AND o.created_at >= UTC_TIMESTAMP() - INTERVAL ? DAY
     GROUP BY oi.product_id, sale_day`,
    [businessId, ...productIds, lookbackDays],
  );

  // Build date axis in Asia/Dhaka
  const nowDhaka = new Date(Date.now() + 6 * 3600_000);
  const dateKeys = [];
  for (let i = lookbackDays - 1; i >= 0; i -= 1) {
    const d = new Date(nowDhaka.getTime() - i * 86_400_000);
    dateKeys.push(d.toISOString().slice(0, 10));
  }

  const byProduct = new Map();
  for (const r of salesRows) {
    const pid = String(r.product_id);
    if (!byProduct.has(pid)) byProduct.set(pid, new Map());
    byProduct.get(pid).set(r.sale_day, Math.max(0, Number(r.net_units ?? 0)));
  }

  const items = products.map((p) => {
    const dayMap = byProduct.get(String(p.id)) ?? new Map();
    const dailySales = dateKeys.map((dk) => dayMap.get(dk) ?? 0);
    return forecastProductDemand({
      productId: p.id,
      name: p.name,
      sku: p.sku,
      stockQty: p.stock_qty,
      lowStockAt: p.low_stock_at,
      dailySales,
    });
  });

  // Sort urgent reorder items first
  items.sort((a, b) => {
    const aDays = a.daysOfStockRemaining ?? 9999;
    const bDays = b.daysOfStockRemaining ?? 9999;
    return aDays - bDays;
  });

  return {
    lookbackDays,
    timezone: 'Asia/Dhaka',
    label: 'Predictions (computed from historical fulfilled sales)',
    items,
  };
}
