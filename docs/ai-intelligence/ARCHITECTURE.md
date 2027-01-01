# NexOps AI — Conversational Intelligence Architecture

## 1. Two Strictly Separated AI Experiences

```
Customer Channels (Messenger / Webchat)
  └─> Customer Commerce Assistant
        ├─> conversationEngine.js (Language EN/BN/Banglish, Intent, Off-topic/Greeting/Thanks, Injection Guard)
        ├─> memory.service.js (ai_conversation_memory: scoped by business + channel + conversation)
        ├─> Real-time Business Context (Products, Variants, Promotions, Enabled Payments, Delivery, Policies, FAQ)
        ├─> handoff.service.js (ai_handoff_requests: dedupe, priority, owner notification, Socket.IO, pause autopilot)
        └─> orderDraft.service.js (Editable staff-approved order drafts)

Owner / Staff Dashboard (Ask AI)
  └─> Owner Business Copilot (Read-Only)
        ├─> dateRange.js (Natural-language Asia/Dhaka date & comparison parser)
        ├─> copilotChat.service.js (Multi-turn planner, follow-up resolution, what-if calculator, 5-part recommendations)
        ├─> copilotTools.service.js (22+ metadata-driven, permission-checked, parameterized read-only SQL tools)
        ├─> Short-lived business+role+params TTL cache (token & DB cost optimization)
        └─> Groq natural explanation layer (with deterministic offline/no-key fallback)
```

## 2. Database Additions (`0047_conversational_intelligence.sql`)

- **`ai_handoff_requests`**: Persistent human escalation lifecycle (`pending`, `assigned`, `in_progress`, `resolved`), `priority` (`normal`, `high`, `urgent`), `channel` (`messenger`, `webchat`), `reason`, `summary`, `assigned_user_id`, `resolved_by_user_id`, and a generated dedupe key (`active_key`) preventing duplicate open escalations for the same conversation.
- **`ai_conversation_memory`**: Compact, bounded, business/channel/conversation-scoped JSON state (`currentProduct`, `selectedVariant`, `quantity`, `budget`, `deliveryLocation`, `lastIntent`, `pendingClarification`, `pendingDraftId`) plus a bounded `summary` (<= 1000 chars) so older history is compressed rather than re-sent verbatim.
