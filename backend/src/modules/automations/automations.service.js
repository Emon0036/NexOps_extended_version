import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { insertAuditLog } from '../audit/audit.repository.js';

export const AUTOMATION_TRIGGERS = Object.freeze([
  'order.created',
  'payment.submitted',
  'payment.verified',
  'order.confirmed',
  'order.shipped',
  'order.delivered',
  'order.cancelled',
  'return.requested',
  'customer.registered',
  'enquiry.received',
  'inventory.low_stock',
  'inventory.out_of_stock',
  'inventory.restocked',
  'cart.abandoned',
  'ai.handoff_requested',
  'schedule.daily',
]);

export const DEFAULT_AUTOMATION_TEMPLATES = Object.freeze([
  {
    key: 'low_stock_alert',
    name: 'Low stock notification',
    description: 'Notify the owner when available stock drops below 5 units.',
    triggerEvent: 'inventory.low_stock',
    conditions: [{ field: 'stockQty', op: 'lt', value: 5 }],
    actions: [{ type: 'notify_owner', title: 'Low stock alert' }],
    cooldownMinutes: 180,
  },
  {
    key: 'pending_payment_reminder',
    name: 'Pending payment reminder',
    description: 'Create a follow-up task when a wallet payment is submitted for review.',
    triggerEvent: 'payment.submitted',
    conditions: [{ field: 'paymentStatus', op: 'eq', value: 'pending' }],
    actions: [{ type: 'create_task', title: 'Verify submitted wallet payment' }],
    cooldownMinutes: 60,
  },
  {
    key: 'auto_invoice',
    name: 'Automatic invoice generation',
    description: 'Prepare invoice record when an order is confirmed.',
    triggerEvent: 'order.confirmed',
    conditions: [],
    actions: [{ type: 'generate_invoice' }],
    cooldownMinutes: 0,
  },
  {
    key: 'shipment_tracking',
    name: 'Shipment tracking notification',
    description: 'Queue shipment notification when an order ships.',
    triggerEvent: 'order.shipped',
    conditions: [],
    actions: [{ type: 'send_email', template: 'order_shipped' }],
    cooldownMinutes: 0,
  },
  {
    key: 'complaint_assignment',
    name: 'Customer complaint assignment',
    description: 'Create a human review task whenever AI handoff is requested.',
    triggerEvent: 'ai.handoff_requested',
    conditions: [],
    actions: [{ type: 'request_human_review', title: 'Review escalated customer conversation' }],
    cooldownMinutes: 15,
  },
  {
    key: 'daily_summary',
    name: 'Daily business summary',
    description: 'Generate daily summary report at end of business day (Asia/Dhaka).',
    triggerEvent: 'schedule.daily',
    conditions: [],
    actions: [{ type: 'generate_report', report: 'daily_summary' }],
    cooldownMinutes: 1200,
  },
  {
    key: 'loyalty_reward',
    name: 'Loyalty reward allocation',
    description: 'Tag loyal customers when an order is delivered.',
    triggerEvent: 'order.delivered',
    conditions: [{ field: 'orderTotal', op: 'gte', value: 1000 }],
    actions: [{ type: 'add_customer_tag', tag: 'Loyal' }],
    cooldownMinutes: 0,
  },
  {
    key: 'abandoned_cart_reminder',
    name: 'Eligible abandoned cart reminder',
    description: 'Send consent-aware reminder for abandoned carts.',
    triggerEvent: 'cart.abandoned',
    conditions: [{ field: 'hasConsent', op: 'eq', value: true }],
    actions: [{ type: 'send_email', template: 'abandoned_cart' }],
    cooldownMinutes: 1440,
  },
]);

/**
 * Pure, safe condition evaluator (no eval, no arbitrary code execution).
 */
export function evaluateConditions(conditions, context) {
  for (const cond of conditions ?? []) {
    const actual = context?.[cond.field];
    switch (cond.op) {
      case 'eq':
        if (actual !== cond.value) return false;
        break;
      case 'neq':
        if (actual === cond.value) return false;
        break;
      case 'lt':
        if (!(Number(actual) < Number(cond.value))) return false;
        break;
      case 'lte':
        if (!(Number(actual) <= Number(cond.value))) return false;
        break;
      case 'gt':
        if (!(Number(actual) > Number(cond.value))) return false;
        break;
      case 'gte':
        if (!(Number(actual) >= Number(cond.value))) return false;
        break;
      case 'contains':
        if (
          !String(actual ?? '')
            .toLowerCase()
            .includes(String(cond.value ?? '').toLowerCase())
        ) {
          return false;
        }
        break;
      default:
        return false;
    }
  }
  return true;
}

const ruleDto = (r) => ({
  id: String(r.id),
  name: r.name,
  description: r.description,
  enabled: Boolean(r.enabled),
  dryRun: Boolean(r.dry_run),
  triggerEvent: r.trigger_event,
  conditions: typeof r.conditions === 'string' ? JSON.parse(r.conditions) : r.conditions,
  actions: typeof r.actions === 'string' ? JSON.parse(r.actions) : r.actions,
  cooldownMinutes: Number(r.cooldown_minutes),
  maxRunsPerDay: Number(r.max_runs_per_day),
  timezone: r.timezone,
  lastTriggeredAt: r.last_triggered_at ? r.last_triggered_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

export async function listRules(db, membership) {
  const [rows] = await db.execute(
    'SELECT * FROM automation_rules WHERE business_id = ? ORDER BY id DESC',
    [membership.businessId],
  );
  return {
    triggers: AUTOMATION_TRIGGERS,
    templates: DEFAULT_AUTOMATION_TEMPLATES,
    rules: rows.map(ruleDto),
  };
}

export async function createRule(db, membership, actor, input) {
  const { businessId } = membership;
  const [res] = await db.execute(
    `INSERT INTO automation_rules
     (business_id, name, description, enabled, dry_run, trigger_event, conditions, actions,
      cooldown_minutes, max_runs_per_day, timezone, created_by_user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      businessId,
      input.name,
      input.description ?? null,
      input.enabled ?? true,
      input.dryRun ?? false,
      input.triggerEvent,
      JSON.stringify(input.conditions ?? []),
      JSON.stringify(input.actions),
      input.cooldownMinutes ?? 60,
      input.maxRunsPerDay ?? 100,
      input.timezone ?? 'Asia/Dhaka',
      actor.userId,
    ],
  );
  await insertAuditLog(db, {
    action: 'automation.rule_created',
    resourceType: 'automation_rule',
    resourceId: String(res.insertId),
    businessId,
    actorUserId: actor.userId,
    requestId: actor.requestId,
    metadata: { name: input.name, trigger: input.triggerEvent },
  });
  const [[row]] = await db.execute(
    'SELECT * FROM automation_rules WHERE business_id = ? AND id = ?',
    [businessId, res.insertId],
  );
  return { rule: ruleDto(row) };
}

export async function updateRule(db, membership, actor, id, input) {
  const { businessId } = membership;
  const [[existing]] = await db.execute(
    'SELECT * FROM automation_rules WHERE business_id = ? AND id = ?',
    [businessId, id],
  );
  if (!existing) throw new AppError(404, 'NOT_FOUND', 'Automation rule not found.');

  await db.execute(
    `UPDATE automation_rules
     SET name = ?, description = ?, enabled = ?, dry_run = ?, trigger_event = ?,
         conditions = ?, actions = ?, cooldown_minutes = ?, max_runs_per_day = ?
     WHERE business_id = ? AND id = ?`,
    [
      input.name ?? existing.name,
      input.description !== undefined ? input.description : existing.description,
      input.enabled !== undefined ? input.enabled : Boolean(existing.enabled),
      input.dryRun !== undefined ? input.dryRun : Boolean(existing.dry_run),
      input.triggerEvent ?? existing.trigger_event,
      input.conditions ? JSON.stringify(input.conditions) : existing.conditions,
      input.actions ? JSON.stringify(input.actions) : existing.actions,
      input.cooldownMinutes ?? existing.cooldown_minutes,
      input.maxRunsPerDay ?? existing.max_runs_per_day,
      businessId,
      id,
    ],
  );
  const [[updated]] = await db.execute(
    'SELECT * FROM automation_rules WHERE business_id = ? AND id = ?',
    [businessId, id],
  );
  return { rule: ruleDto(updated) };
}

export async function deleteRule(db, membership, actor, id) {
  const [res] = await db.execute('DELETE FROM automation_rules WHERE business_id = ? AND id = ?', [
    membership.businessId,
    id,
  ]);
  if (!res.affectedRows) throw new AppError(404, 'NOT_FOUND', 'Automation rule not found.');
  await insertAuditLog(db, {
    action: 'automation.rule_deleted',
    resourceType: 'automation_rule',
    resourceId: String(id),
    businessId: membership.businessId,
    actorUserId: actor.userId,
    requestId: actor.requestId,
  });
}

/**
 * Triggers matching rules safely with idempotency (`eventKey`), cooldowns, daily limits,
 * and dry-run support.
 */
export async function triggerAutomationEvent(db, businessId, triggerEvent, eventKey, context = {}) {
  const [rules] = await db.execute(
    'SELECT * FROM automation_rules WHERE business_id = ? AND trigger_event = ? AND enabled = TRUE',
    [businessId, triggerEvent],
  );
  const results = [];

  for (const r of rules) {
    const rule = ruleDto(r);
    if (!evaluateConditions(rule.conditions, context)) {
      results.push({ ruleId: rule.id, status: 'skipped', reason: 'conditions_not_met' });
      continue;
    }

    // Cooldown check
    if (rule.cooldownMinutes > 0 && r.last_triggered_at) {
      const elapsedMin = (Date.now() - r.last_triggered_at.getTime()) / 60_000;
      if (elapsedMin < rule.cooldownMinutes) {
        results.push({ ruleId: rule.id, status: 'skipped', reason: 'cooldown_active' });
        continue;
      }
    }

    // Daily execution cap check
    const [[{ todayCount }]] = await db.execute(
      `SELECT COUNT(*) AS todayCount FROM automation_runs
       WHERE business_id = ? AND rule_id = ? AND created_at >= UTC_TIMESTAMP() - INTERVAL 24 HOUR`,
      [businessId, rule.id],
    );
    if (Number(todayCount) >= rule.maxRunsPerDay) {
      results.push({ ruleId: rule.id, status: 'skipped', reason: 'daily_limit_reached' });
      continue;
    }

    const runStatus = rule.dryRun ? 'dry_run' : 'executed';
    try {
      await withTransaction(db, async (conn) => {
        await conn.execute(
          `INSERT INTO automation_runs (business_id, rule_id, event_key, status, detail)
           VALUES (?, ?, ?, ?, ?)`,
          [businessId, rule.id, eventKey, runStatus, JSON.stringify({ actions: rule.actions })],
        );
        if (!rule.dryRun) {
          for (const action of rule.actions) {
            if (['create_task', 'notify_owner', 'request_human_review'].includes(action.type)) {
              await conn.execute(
                `INSERT INTO internal_tasks (business_id, title, notes, source_rule_id)
                 VALUES (?, ?, ?, ?)`,
                [
                  businessId,
                  String(action.title || rule.name).slice(0, 160),
                  `Triggered by ${triggerEvent} (${eventKey})`,
                  rule.id,
                ],
              );
            }
          }
          await conn.execute(
            'UPDATE automation_rules SET last_triggered_at = UTC_TIMESTAMP(3) WHERE business_id = ? AND id = ?',
            [businessId, rule.id],
          );
        }
      });
      results.push({ ruleId: rule.id, status: runStatus });
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        results.push({ ruleId: rule.id, status: 'skipped', reason: 'duplicate_event' });
      } else {
        throw err;
      }
    }
  }
  return results;
}

export async function listRunsAndTasks(db, membership) {
  const { businessId } = membership;
  const [runs] = await db.execute(
    `SELECT ar.id, ar.rule_id, r.name AS rule_name, ar.event_key, ar.status, ar.created_at
     FROM automation_runs ar
     JOIN automation_rules r ON r.business_id = ar.business_id AND r.id = ar.rule_id
     WHERE ar.business_id = ?
     ORDER BY ar.id DESC LIMIT 50`,
    [businessId],
  );
  const [tasks] = await db.execute(
    `SELECT id, title, notes, status, source_rule_id, created_at
     FROM internal_tasks
     WHERE business_id = ?
     ORDER BY id DESC LIMIT 50`,
    [businessId],
  );
  return {
    runs: runs.map((r) => ({
      id: String(r.id),
      ruleId: String(r.rule_id),
      ruleName: r.rule_name,
      eventKey: r.event_key,
      status: r.status,
      createdAt: r.created_at.toISOString(),
    })),
    tasks: tasks.map((t) => ({
      id: String(t.id),
      title: t.title,
      notes: t.notes,
      status: t.status,
      sourceRuleId: t.source_rule_id ? String(t.source_rule_id) : null,
      createdAt: t.created_at.toISOString(),
    })),
  };
}
