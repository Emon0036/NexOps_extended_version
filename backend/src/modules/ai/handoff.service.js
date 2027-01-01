/**
 * Intelligent Human Handoff Workflow (Phase 05).
 *
 * Manages persistent escalation records in `ai_handoff_requests`:
 * - Prevents duplicate open escalations per conversation (`uq_ai_handoff_open`).
 * - Tracks status (`pending`, `assigned`, `in_progress`, `resolved`) and priority (`normal`, `high`, `urgent`).
 * - Emits real-time Socket.IO events to `inbox:<businessId>`.
 * - Fires Automation Center event `ai.handoff_requested` when a new handoff is created.
 * - Pauses auto-pilot while an open handoff exists; resolving resumes normal eligibility.
 */

import { AppError } from '../../shared/errors.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { triggerAutomationEvent } from '../automations/automations.service.js';

function shape(row) {
  return {
    id: String(row.id),
    businessId: String(row.business_id),
    channel: row.channel,
    conversationKey: row.conversation_key,
    conversationId: row.conversation_id === null ? null : String(row.conversation_id),
    webChatSessionId: row.web_chat_session_id === null ? null : String(row.web_chat_session_id),
    customerName: row.customer_name ?? null,
    sourcePageName: row.source_page_name ?? null,
    status: row.status,
    priority: row.priority,
    reason: row.reason,
    summary: row.summary ?? null,
    assignedUserId: row.assigned_user_id === null ? null : String(row.assigned_user_id),
    resolvedByUserId: row.resolved_by_user_id === null ? null : String(row.resolved_by_user_id),
    resolvedAt: row.resolved_at ? row.resolved_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * Checks whether a conversation currently has an open (unresolved) human handoff.
 */
export async function findOpenHandoff(db, businessId, channel, conversationKey) {
  const activeKey = `${channel}:${String(conversationKey)}`;
  const [[row]] = await db.execute(
    `SELECT * FROM ai_handoff_requests
     WHERE business_id = ? AND active_key = ?
     LIMIT 1`,
    [businessId, activeKey],
  );
  return row ? shape(row) : null;
}

/**
 * Creates a new human handoff request, or reuses an already-open one for the same conversation
 * (preventing duplicate escalations and repeated waiting messages).
 *
 * @returns {Promise<{ handoff: ReturnType<typeof shape>, created: boolean }>}
 */
export async function createOrReuseHandoff(
  db,
  {
    businessId,
    channel,
    conversationKey,
    conversationId = null,
    webChatSessionId = null,
    customerName = null,
    sourcePageName = null,
    priority = 'normal',
    reason = 'needs_human',
    summary = null,
    realtime = null,
  },
) {
  const existing = await findOpenHandoff(db, businessId, channel, conversationKey);
  if (existing) {
    // Escalate priority upward if a higher-priority issue arrives while open
    const rank = { normal: 1, high: 2, urgent: 3 };
    if ((rank[priority] ?? 1) > (rank[existing.priority] ?? 1)) {
      await db.execute(
        'UPDATE ai_handoff_requests SET priority = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE business_id = ? AND id = ?',
        [priority, businessId, existing.id],
      );
      existing.priority = priority;
    }
    return { handoff: existing, created: false };
  }

  let insertedId;
  try {
    const [result] = await db.execute(
      `INSERT INTO ai_handoff_requests
         (business_id, channel, conversation_key, conversation_id, web_chat_session_id,
          customer_name, source_page_name, status, priority, reason, summary)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      [
        businessId,
        channel,
        String(conversationKey),
        conversationId,
        webChatSessionId,
        customerName ? String(customerName).slice(0, 160) : null,
        sourcePageName ? String(sourcePageName).slice(0, 160) : null,
        priority,
        String(reason).slice(0, 80),
        summary ? String(summary).slice(0, 1000) : null,
      ],
    );
    insertedId = String(result.insertId);
  } catch (err) {
    if (err?.code === 'ER_DUP_ENTRY') {
      const raced = await findOpenHandoff(db, businessId, channel, conversationKey);
      if (raced) return { handoff: raced, created: false };
    }
    throw err;
  }

  const [[row]] = await db.execute(
    'SELECT * FROM ai_handoff_requests WHERE business_id = ? AND id = ?',
    [businessId, insertedId],
  );
  const handoff = shape(row);

  realtime?.emitToBusiness?.(businessId, 'handoff:updated', {
    action: 'created',
    handoff,
  });

  // Fire Automation Center hook non-blocking (never fail handoff if automation fails)
  try {
    await triggerAutomationEvent(db, businessId, 'ai.handoff_requested', {
      handoffId: handoff.id,
      channel: handoff.channel,
      priority: handoff.priority,
      reason: handoff.reason,
      customerName: handoff.customerName,
    });
  } catch {
    // Non-fatal: handoff record is already persisted.
  }

  return { handoff, created: true };
}

export async function listHandoffs(db, membership, { status, priority, limit = 50 } = {}) {
  const clauses = ['business_id = ?'];
  const params = [membership.businessId];
  if (status === 'open') {
    clauses.push("status IN ('pending', 'assigned', 'in_progress')");
  } else if (status) {
    clauses.push('status = ?');
    params.push(status);
  }
  if (priority) {
    clauses.push('priority = ?');
    params.push(priority);
  }
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
  const [rows] = await db.execute(
    `SELECT * FROM ai_handoff_requests
     WHERE ${clauses.join(' AND ')}
     ORDER BY FIELD(status, 'pending', 'assigned', 'in_progress', 'resolved'),
              FIELD(priority, 'urgent', 'high', 'normal'),
              created_at DESC
     LIMIT ${safeLimit}`,
    params,
  );
  const [[counts]] = await db.execute(
    `SELECT
       SUM(status IN ('pending', 'assigned', 'in_progress')) AS open_count,
       SUM(status = 'pending') AS pending_count,
       SUM(status IN ('pending', 'assigned', 'in_progress') AND priority = 'urgent') AS urgent_count
     FROM ai_handoff_requests
     WHERE business_id = ?`,
    [membership.businessId],
  );
  return {
    counts: {
      open: Number(counts?.open_count ?? 0),
      pending: Number(counts?.pending_count ?? 0),
      urgent: Number(counts?.urgent_count ?? 0),
    },
    handoffs: rows.map(shape),
  };
}

export async function updateHandoff(db, membership, actor, id, input, realtime = null) {
  const [[existing]] = await db.execute(
    'SELECT * FROM ai_handoff_requests WHERE business_id = ? AND id = ?',
    [membership.businessId, id],
  );
  if (!existing) throw new AppError(404, 'NOT_FOUND', 'Handoff request not found.');

  const nextStatus = input.status ?? existing.status;
  const nextPriority = input.priority ?? existing.priority;
  const nextAssigned =
    input.assignedUserId !== undefined
      ? input.assignedUserId
      : nextStatus === 'assigned' || nextStatus === 'in_progress'
        ? (existing.assigned_user_id ?? actor.userId)
        : existing.assigned_user_id;
  const resolvedBy = nextStatus === 'resolved' ? actor.userId : null;
  const resolvedAt = nextStatus === 'resolved' ? new Date() : null;

  await db.execute(
    `UPDATE ai_handoff_requests
     SET status = ?, priority = ?, assigned_user_id = ?, resolved_by_user_id = ?, resolved_at = ?
     WHERE business_id = ? AND id = ?`,
    [nextStatus, nextPriority, nextAssigned, resolvedBy, resolvedAt, membership.businessId, id],
  );

  await insertAuditLog(db, {
    action: 'ai.handoff_updated',
    resourceType: 'ai_handoff_request',
    resourceId: String(id),
    businessId: membership.businessId,
    actorUserId: actor.userId,
    requestId: actor.requestId,
    metadata: { status: nextStatus, priority: nextPriority },
  });

  const [[updated]] = await db.execute(
    'SELECT * FROM ai_handoff_requests WHERE business_id = ? AND id = ?',
    [membership.businessId, id],
  );
  const handoff = shape(updated);
  realtime?.emitToBusiness?.(membership.businessId, 'handoff:updated', {
    action: 'updated',
    handoff,
  });
  return { handoff };
}
