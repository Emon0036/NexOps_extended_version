import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../audit/audit.repository.js';
import { sendMessage } from '../messenger/messenger.service.js';
import * as repo from './ai.repository.js';
import { autopilotDraft } from './ai.service.js';
import { classifyCustomerMessage, handoffCustomerMessage } from './conversationEngine.js';
import { createOrReuseHandoff, findOpenHandoff } from './handoff.service.js';
import { extractMemorySignals, loadMemory, saveMemory } from './memory.service.js';

const HOUR_MS = 60 * 60 * 1000;

function startOfUtcDay() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** The customer message that started this run must still be the newest message. */
async function stillLatest(db, businessId, conversationId, triggerMessageId) {
  const latest = await repo.latestMessage(db, businessId, conversationId);
  return latest?.direction === 'inbound' && String(latest.id) === String(triggerMessageId);
}

async function autopilotOn(db, config, businessId) {
  const settings = await repo.findSettings(db, businessId);
  return Boolean(
    config.ai.configured &&
    settings?.enabled &&
    settings.autopilot_enabled &&
    settings.disclosure_accepted_at,
  );
}

const SEND_FAILURES = {
  MESSAGING_WINDOW_CLOSED: ['handed_over', 'window_closed'],
  MESSAGE_DELIVERY_UNKNOWN: ['failed', 'delivery_unknown'],
};

/**
 * Answers one new customer message automatically when the owner turned the auto-pilot on.
 * Anything the AI is not sure about is left for a person. Never throws for expected outcomes.
 * @returns {Promise<{ outcome: string, reason?: string } | null>} null when nothing was claimed
 */
export async function runAutopilot({
  db,
  config,
  io,
  logger,
  businessId,
  conversationId,
  triggerMessageId,
  provider,
}) {
  if (!(await autopilotOn(db, config, businessId))) return null;
  if (!(await stillLatest(db, businessId, conversationId, triggerMessageId))) return null;
  // Never restart automatic replies while an open human handoff is active for this conversation.
  const openHandoff = await findOpenHandoff(db, businessId, 'messenger', conversationId).catch(
    () => null,
  );
  if (openHandoff) return null;

  const runId = await repo.claimAutopilotRun(db, businessId, conversationId, triggerMessageId);
  if (!runId) return null; // Already handled (webhook replay or a second worker).

  const finish = async (outcome, reason, replyMessageId) => {
    await repo.finishAutopilotRun(db, businessId, runId, outcome, reason, replyMessageId);
    await insertAuditLog(db, {
      action: outcome === 'sent' ? 'ai.autopilot_sent' : 'ai.autopilot_handed_over',
      resourceType: 'conversation',
      resourceId: conversationId,
      businessId,
      actorUserId: null,
      requestId: `autopilot:${runId}`,
      metadata: reason ? { outcome, reason } : { outcome },
    });
    io?.to(`inbox:${businessId}`).emit('inbox:updated', {
      businessId,
      conversationId,
      messageId: replyMessageId ?? String(triggerMessageId),
    });
    return reason ? { outcome, reason } : { outcome };
  };

  try {
    if (
      (await repo.autopilotSentSince(db, businessId, startOfUtcDay())) >=
      config.ai.autopilotDailyLimit
    ) {
      return await finish('handed_over', 'daily_limit');
    }
    if (
      (await repo.autopilotSentSince(
        db,
        businessId,
        new Date(Date.now() - HOUR_MS),
        conversationId,
      )) >= config.ai.autopilotConversationHourlyLimit
    ) {
      return await finish('handed_over', 'conversation_limit');
    }

    // Classify message intent, language, greetings/off-topic, and urgent escalation triggers
    const latestMsg = await repo.latestMessage(db, businessId, conversationId);
    const latestText = String(latestMsg?.message_text ?? '');
    const priorMemory = await loadMemory(db, businessId, 'messenger', conversationId).catch(() => ({
      state: {},
    }));
    const classification = classifyCustomerMessage(latestText, {
      hasProductContext: Boolean(priorMemory?.state?.currentProduct),
    });
    const signals = extractMemorySignals(latestText);
    await saveMemory(db, businessId, 'messenger', conversationId, {
      ...signals,
      lastIntent: classification.intent,
    }).catch(() => {});

    // Handle urgent/explicit human escalations cleanly with dedupe & priority
    if (classification.needsHuman) {
      const { created } = await createOrReuseHandoff(db, {
        businessId,
        channel: 'messenger',
        conversationKey: String(conversationId),
        conversationId,
        priority: classification.handoffPriority ?? 'normal',
        reason: classification.handoffReason ?? 'needs_human',
        summary: latestText.slice(0, 400),
        realtime: io ? { emitToBusiness: (bId, ev, p) => io.to(`inbox:${bId}`).emit(ev, p) } : null,
      });
      if (created && (await autopilotOn(db, config, businessId))) {
        try {
          await sendMessage(
            db,
            config,
            { businessId },
            {
              userId: null,
              name: 'AI auto-pilot',
              requestId: `autopilot:${runId}`,
              authorKind: 'ai_autopilot',
            },
            conversationId,
            {
              text: handoffCustomerMessage(classification.language),
              clientRequestId: randomUUID(),
            },
          );
        } catch {
          // Handoff is still recorded even if Messenger send fails.
        }
      }
      return await finish('handed_over', classification.handoffReason ?? 'needs_human');
    }

    // Natural greetings, thank-yous, and polite off-topic redirects never need human handoff
    if (classification.directReply) {
      if (!(await autopilotOn(db, config, businessId))) {
        return await finish('handed_over', 'turned_off');
      }
      if (!(await stillLatest(db, businessId, conversationId, triggerMessageId))) {
        return await finish('handed_over', 'superseded');
      }
      try {
        const { message } = await sendMessage(
          db,
          config,
          { businessId },
          {
            userId: null,
            name: 'AI auto-pilot',
            requestId: `autopilot:${runId}`,
            authorKind: 'ai_autopilot',
          },
          conversationId,
          { text: classification.directReply, clientRequestId: randomUUID() },
        );
        return await finish('sent', null, message?.id ?? null);
      } catch (error) {
        const [outcome, reason] = SEND_FAILURES[error?.code] ?? ['failed', 'send_failed'];
        logger?.warn({ code: error?.code ?? 'SEND_ERROR' }, 'AI auto-pilot send failed');
        return await finish(outcome, reason);
      }
    }

    let suggestion;
    try {
      ({ suggestion } = await autopilotDraft(db, config, businessId, conversationId, provider));
    } catch (error) {
      logger?.warn({ code: error?.code ?? 'AI_ERROR' }, 'AI auto-pilot draft failed');
      return await finish('handed_over', 'ai_error');
    }
    if (suggestion.needsHuman || !suggestion.sources?.length) {
      const reason = suggestion.needsHuman ? 'not_confident' : 'no_source';
      await createOrReuseHandoff(db, {
        businessId,
        channel: 'messenger',
        conversationKey: String(conversationId),
        conversationId,
        priority: 'normal',
        reason,
        summary: latestText.slice(0, 400),
        realtime: io ? { emitToBusiness: (bId, ev, p) => io.to(`inbox:${bId}`).emit(ev, p) } : null,
      }).catch(() => {});
      return await finish('handed_over', reason);
    }

    // Generation takes seconds: the owner may have paused it, or someone may have replied.
    if (!(await autopilotOn(db, config, businessId))) {
      return await finish('handed_over', 'turned_off');
    }
    if (!(await stillLatest(db, businessId, conversationId, triggerMessageId))) {
      return await finish('handed_over', 'superseded');
    }

    try {
      const { message } = await sendMessage(
        db,
        config,
        { businessId },
        {
          userId: null,
          name: 'AI auto-pilot',
          requestId: `autopilot:${runId}`,
          authorKind: 'ai_autopilot',
        },
        conversationId,
        { text: suggestion.reply, clientRequestId: randomUUID() },
      );
      return await finish('sent', null, message?.id ?? null);
    } catch (error) {
      const [outcome, reason] = SEND_FAILURES[error?.code] ?? ['failed', 'send_failed'];
      logger?.warn({ code: error?.code ?? 'SEND_ERROR' }, 'AI auto-pilot send failed');
      return await finish(outcome, reason);
    }
  } catch (error) {
    logger?.error({ code: error?.code ?? 'AUTOPILOT_ERROR' }, 'AI auto-pilot run failed');
    await repo.finishAutopilotRun(db, businessId, runId, 'failed', 'internal_error', null);
    return { outcome: 'failed', reason: 'internal_error' };
  }
}
