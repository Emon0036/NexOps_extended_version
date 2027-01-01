/**
 * Proactive AI Business Alerts (Phase 12).
 *
 * Uses deterministic rules & thresholds on authorized business records,
 * formats clear actionable alerts, and integrates with the Automation Center.
 */

import { hasCapability } from '../../shared/security/permissions.js';
import { triggerAutomationEvent } from '../automations/automations.service.js';

/**
 * Evaluates deterministic business health alerts scoped to one business and filtered by role.
 * @param {import('mysql2/promise').Pool} db
 * @param {{ businessId: string, role: string }} membership
 * @param {{ dispatchAutomations?: boolean }} [opts]
 */
export async function evaluateProactiveAlerts(
  db,
  membership,
  { dispatchAutomations = false } = {},
) {
  const { businessId, role } = membership;
  const alerts = [];

  if (hasCapability(role, 'inbox.read')) {
    const [[handoffs]] = await db
      .execute(
        `SELECT
           COUNT(*) AS open_count,
           SUM(priority = 'urgent') AS urgent_count
         FROM ai_handoff_requests
         WHERE business_id = ? AND status IN ('pending', 'assigned', 'in_progress')`,
        [businessId],
      )
      .catch(() => [[{ open_count: 0, urgent_count: 0 }]]);
    const openHandoffs = Number(handoffs?.open_count ?? 0);
    const urgentHandoffs = Number(handoffs?.urgent_count ?? 0);
    if (openHandoffs > 0) {
      alerts.push({
        key: 'pending_handoffs',
        severity: urgentHandoffs > 0 ? 'urgent' : 'high',
        count: openHandoffs,
        title: `${openHandoffs} customer${openHandoffs === 1 ? '' : 's'} waiting for human assistance`,
        detail:
          urgentHandoffs > 0
            ? `${urgentHandoffs} marked urgent (payment dispute or complaint).`
            : 'Open handoff requests in Inbox require staff review.',
        actionPath: 'inbox',
      });
    }
  }

  if (hasCapability(role, 'inventory.read')) {
    const [[stock]] = await db.execute(
      `SELECT
         SUM(stock_qty = 0) AS out_of_stock,
         SUM(stock_qty > 0 AND stock_qty <= low_stock_at) AS low_stock
       FROM products
       WHERE business_id = ? AND status = 'active'`,
      [businessId],
    );
    const outCount = Number(stock?.out_of_stock ?? 0);
    const lowCount = Number(stock?.low_stock ?? 0);
    if (outCount > 0) {
      alerts.push({
        key: 'out_of_stock',
        severity: 'high',
        count: outCount,
        title: `${outCount} active product${outCount === 1 ? '' : 's'} out of stock`,
        detail: 'Restock or archive sold-out items to avoid missed sales.',
        actionPath: 'inventory?status=alerts',
      });
      if (dispatchAutomations) {
        await triggerAutomationEvent(db, businessId, 'inventory.out_of_stock', {
          count: outCount,
        }).catch(() => {});
      }
    }
    if (lowCount > 0) {
      alerts.push({
        key: 'low_stock',
        severity: 'normal',
        count: lowCount,
        title: `${lowCount} active product${lowCount === 1 ? '' : 's'} running low`,
        detail: 'At or below their configured low-stock thresholds.',
        actionPath: 'inventory?status=alerts',
      });
      if (dispatchAutomations) {
        await triggerAutomationEvent(db, businessId, 'inventory.low_stock', {
          count: lowCount,
        }).catch(() => {});
      }
    }
  }

  if (hasCapability(role, 'payments.read')) {
    const [[pay]] = await db
      .execute(
        `SELECT COUNT(*) AS cnt
         FROM order_payments
         WHERE business_id = ? AND is_demo = FALSE AND status = 'under_review'`,
        [businessId],
      )
      .catch(() => [[{ cnt: 0 }]]);
    const payCount = Number(pay?.cnt ?? 0);
    if (payCount > 0) {
      alerts.push({
        key: 'pending_payments',
        severity: 'high',
        count: payCount,
        title: `${payCount} wallet payment${payCount === 1 ? '' : 's'} awaiting verification`,
        detail: 'Verify or reject submitted transaction IDs so orders can proceed.',
        actionPath: 'orders',
      });
    }
  }

  if (hasCapability(role, 'orders.read')) {
    const [[delayed]] = await db.execute(
      `SELECT COUNT(*) AS cnt
       FROM orders
       WHERE business_id = ? AND is_demo = FALSE AND status = 'pending'
         AND created_at < DATE_SUB(NOW(), INTERVAL 24 HOUR)`,
      [businessId],
    );
    const delayedCount = Number(delayed?.cnt ?? 0);
    if (delayedCount > 0) {
      alerts.push({
        key: 'delayed_orders',
        severity: 'high',
        count: delayedCount,
        title: `${delayedCount} order${delayedCount === 1 ? '' : 's'} pending for over 24 hours`,
        detail: 'Unconfirmed orders older than 24 hours risk cancellation.',
        actionPath: 'orders?status=pending',
      });
    }
  }

  return {
    evaluatedAt: new Date().toISOString(),
    alerts,
  };
}
