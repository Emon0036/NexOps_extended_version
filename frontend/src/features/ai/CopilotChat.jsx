import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Download,
  MessageSquarePlus,
  Pencil,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react';
import { businessPath } from '../../app/navigation.js';
import { canOpen } from '../../app/permissions.js';
import { useResource } from '../../shared/lib/useResource.js';
import { Button } from '../../shared/ui/Button.jsx';
import { Card } from '../../shared/ui/Card.jsx';
import { Field, Input, Textarea } from '../../shared/ui/form.jsx';
import { Skeleton } from '../../shared/ui/states.jsx';
import {
  chatWithCopilot,
  deleteCopilotConversation,
  getCopilotMessages,
  getProactiveAlerts,
  listCopilotConversations,
  renameCopilotConversation,
} from './aiApi.js';

const DEFAULT_SUGGESTIONS = [
  "What were today's total sales?",
  'What was my net operating profit this month?',
  'Compare this month with last month.',
  'How many orders are pending right now?',
  'Which products are running out of stock?',
  'How many customers are waiting for a reply?',
  'How can I improve profit and reduce cancellations?',
];

const KIND_BADGE = {
  recorded: 'Recorded',
  calculated: 'Calculated',
  prediction: 'Prediction',
  hypothetical: 'Hypothetical',
};

function BarChart({ chart }) {
  if (!chart?.points?.length) return null;
  const max = Math.max(...chart.points.map((p) => Math.abs(Number(p.value) || 0)), 1);
  return (
    <div className="rounded-ui border border-line bg-surface-2 p-3">
      <p className="text-xs font-medium text-muted">
        {chart.title} ({chart.unit})
      </p>
      <div className="mt-2 space-y-2">
        {chart.points.map((pt, i) => {
          const pct = Math.max(4, Math.round((Math.abs(Number(pt.value) || 0) / max) * 100));
          return (
            <div key={i} className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-muted">{pt.label}</span>
                <span className="font-medium tabular-nums">
                  {Number(pt.value).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{' '}
                  {chart.unit}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
                <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FormattedText({ text }) {
  const paragraphs = String(text ?? '')
    .split(/\n{2,}/)
    .filter(Boolean);
  return (
    <div className="space-y-2 text-sm leading-6">
      {paragraphs.map((block, idx) => {
        if (block.startsWith('### ')) {
          return (
            <h4 key={idx} className="font-head text-sm font-semibold">
              {block.slice(4)}
            </h4>
          );
        }
        const parts = block.split(/(\*\*[^*]+\*\*)/g);
        return (
          <p key={idx} className="whitespace-pre-line wrap-anywhere">
            {parts.map((part, j) =>
              part.startsWith('**') && part.endsWith('**') ? (
                <strong key={j}>{part.slice(2, -2)}</strong>
              ) : (
                part
              ),
            )}
          </p>
        );
      })}
    </div>
  );
}

function AssistantMessage({ message, businessId, onFollowUp, onRegenerate, busy }) {
  const [copied, setCopied] = useState(false);
  const payload = message.payload ?? message;
  const text = payload.aiNarrative
    ? `${payload.aiNarrative}\n\n${payload.reply ?? message.content}`
    : (payload.reply ?? message.content);

  async function copyText() {
    try {
      await navigator.clipboard?.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in some environments.
    }
  }

  function downloadMarkdown() {
    const md = [
      `# ${payload.metadata?.businessName ?? 'Business'} — Copilot Report`,
      payload.metadata?.period
        ? `Period: ${payload.metadata.period.from} to ${payload.metadata.period.to} (${payload.metadata.timezone ?? 'Asia/Dhaka'})`
        : '',
      '',
      text,
      ...(payload.sources?.length ? ['', `Sources: ${payload.sources.join(', ')}`] : []),
    ].join('\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexops-copilot-report-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-3 rounded-ui border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-ink">NexOps Business Copilot</span>
          {payload.metadata?.period && (
            <span>
              · {payload.metadata.period.from}
              {payload.metadata.period.to !== payload.metadata.period.from
                ? ` – ${payload.metadata.period.to}`
                : ''}{' '}
              ({payload.metadata.timezone ?? 'Asia/Dhaka'})
            </span>
          )}
          {payload.metadata?.dataKind && KIND_BADGE[payload.metadata.dataKind] && (
            <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium">
              {KIND_BADGE[payload.metadata.dataKind]}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={copyText}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-surface-2"
            aria-label="Copy response"
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            onClick={downloadMarkdown}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-surface-2"
            aria-label="Download report"
          >
            <Download size={13} />
            <span>Export</span>
          </button>
          {onRegenerate && (
            <button
              type="button"
              disabled={busy}
              onClick={onRegenerate}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-surface-2 disabled:opacity-50"
              aria-label="Regenerate response"
            >
              <RotateCcw size={13} />
              <span>Regenerate</span>
            </button>
          )}
        </div>
      </div>

      <FormattedText text={text} />

      {payload.kpis?.length > 0 && (
        <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {payload.kpis.map((kpi, idx) => (
            <div key={idx} className="rounded-ui border border-line bg-surface-2 p-2.5">
              <dt className="flex items-center justify-between gap-1 text-[11px] text-muted">
                <span>{kpi.label}</span>
                {kpi.kind && KIND_BADGE[kpi.kind] && (
                  <span className="text-[10px] opacity-80">{KIND_BADGE[kpi.kind]}</span>
                )}
              </dt>
              <dd className="mt-1 text-base font-semibold tabular-nums wrap-anywhere">
                {kpi.value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {payload.chart && <BarChart chart={payload.chart} />}

      {payload.tables?.length > 0 &&
        payload.tables.map((tbl, tIdx) => (
          <div key={tIdx} className="overflow-x-auto rounded-ui border border-line">
            {tbl.title && (
              <div className="border-b border-line bg-surface-2 px-3 py-1.5 text-xs font-semibold">
                {tbl.title}
              </div>
            )}
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  {tbl.columns.map((col, cIdx) => (
                    <th
                      key={cIdx}
                      scope="col"
                      className={`px-3 py-1.5 font-medium ${cIdx === 0 ? 'text-left' : 'text-right'}`}
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tbl.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="border-t border-line">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className={`px-3 py-1.5 ${
                          cIdx === 0
                            ? 'text-left font-medium wrap-anywhere'
                            : 'text-right tabular-nums'
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {payload.limitations?.length > 0 && (
        <div className="space-y-1 rounded-ui bg-surface-2 px-3 py-2 text-xs text-muted">
          {payload.limitations.map((lim, i) => (
            <p key={i}>Note: {lim}</p>
          ))}
        </div>
      )}

      {payload.actions?.length > 0 && (
        <div className="flex flex-wrap gap-3 pt-1 text-xs font-medium text-primary">
          {payload.actions.map((act, i) => (
            <Link
              key={i}
              to={businessPath(businessId, act.path)}
              className="inline-flex items-center gap-1 hover:underline"
            >
              {act.label} <ArrowRight size={13} />
            </Link>
          ))}
        </div>
      )}

      {payload.sources?.length > 0 && (
        <p className="text-[11px] text-muted">Sources: {payload.sources.join(' · ')}</p>
      )}

      {payload.followUps?.length > 0 && onFollowUp && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {payload.followUps.map((fq, i) => (
            <button
              key={i}
              type="button"
              disabled={busy}
              onClick={() => onFollowUp(fq)}
              className="cursor-pointer rounded-ui border border-line px-2.5 py-1 text-xs hover:bg-surface-2 disabled:opacity-50"
            >
              {fq}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CopilotChat({ businessId, role }) {
  const bottomRef = useRef(null);
  const seqRef = useRef(0);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [question, setQuestion] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [renamingId, setRenamingId] = useState(null);
  const [renameText, setRenameText] = useState('');

  const convList = useResource('copilot-convs:' + businessId, (s) =>
    listCopilotConversations(businessId, s),
  );
  const alertsRes = useResource('copilot-alerts:' + businessId, (s) =>
    getProactiveAlerts(businessId, s),
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages.length]);

  async function openConversation(convId) {
    setActiveId(convId);
    setError('');
    setLoadingThread(true);
    try {
      const data = await getCopilotMessages(businessId, convId);
      setMessages(data.messages ?? []);
    } catch (e) {
      setError(e.message || 'Could not load conversation.');
    } finally {
      setLoadingThread(false);
    }
  }

  function startNewChat() {
    setActiveId(null);
    setMessages([]);
    setError('');
    setQuestion('');
  }

  async function handleRename(convId) {
    if (!renameText.trim()) {
      setRenamingId(null);
      return;
    }
    try {
      await renameCopilotConversation(businessId, convId, renameText.trim());
      setRenamingId(null);
      convList.reload();
    } catch (e) {
      setError(e.message || 'Rename failed.');
    }
  }

  async function handleDelete(convId) {
    try {
      await deleteCopilotConversation(businessId, convId);
      if (activeId === convId) startNewChat();
      convList.reload();
    } catch (e) {
      setError(e.message || 'Delete failed.');
    }
  }

  async function sendQuestion(promptText) {
    const q = (promptText ?? question).trim();
    if (!q || pending) return;
    if (
      Boolean(from) !== Boolean(to) ||
      (from && to && (from > to || Date.parse(to) - Date.parse(from) > 365 * 86400000))
    ) {
      setError('Select both dates in order, up to 366 days.');
      return;
    }

    setPending(true);
    setError('');
    setQuestion('');
    seqRef.current += 1;
    const optimisticUser = { id: `tmp-${seqRef.current}`, role: 'user', content: q };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const res = await chatWithCopilot(businessId, {
        question: q,
        ...(activeId ? { conversationId: activeId } : {}),
        ...(from && to ? { from, to } : {}),
      });
      if (!activeId && res.conversationId) {
        setActiveId(res.conversationId);
        convList.reload();
      }
      seqRef.current += 1;
      setMessages((prev) => [
        ...prev,
        {
          id: res.messageId || `asst-${seqRef.current}`,
          role: 'assistant',
          content: res.reply,
          payload: res,
        },
      ]);
    } catch (e) {
      setError(
        e.status === 403
          ? 'Your role does not have permission to access this data.'
          : e.message || 'Copilot request failed. Please try again.',
      );
    } finally {
      setPending(false);
    }
  }

  const lastUserPrompt = [...messages].reverse().find((m) => m.role === 'user')?.content;
  const suggestions = convList.data?.suggestedQuestions?.length
    ? convList.data.suggestedQuestions
    : DEFAULT_SUGGESTIONS;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[260px_1fr]">
      {/* Conversation History Sidebar */}
      <Card className="min-w-0 space-y-3 p-3">
        <Button
          variant="primary"
          size="sm"
          className="w-full"
          icon={<MessageSquarePlus size={15} />}
          onClick={startNewChat}
        >
          New chat
        </Button>

        <div className="space-y-1">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-medium text-muted">Conversations</span>
            <button
              type="button"
              onClick={convList.reload}
              className="rounded p-1 text-muted hover:bg-surface-2"
              aria-label="Refresh conversations"
            >
              <RefreshCw size={12} />
            </button>
          </div>
          {convList.status === 'loading' && <Skeleton className="h-24" />}
          {convList.data?.conversations?.length === 0 && (
            <p className="px-1 text-xs text-muted">No conversations yet.</p>
          )}
          <ul className="max-h-96 space-y-1 overflow-y-auto">
            {(convList.data?.conversations ?? []).map((conv) => (
              <li
                key={conv.id}
                className={`group flex items-center justify-between gap-1 rounded-ui px-2 py-1.5 text-[13px] ${
                  activeId === conv.id ? 'bg-surface-2 font-medium' : 'hover:bg-surface-2'
                }`}
              >
                {renamingId === conv.id ? (
                  <input
                    className="w-full rounded border border-line bg-surface px-1.5 py-0.5 text-xs"
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                    onBlur={() => handleRename(conv.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleRename(conv.id);
                      if (e.key === 'Escape') setRenamingId(null);
                    }}
                    autoFocus
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => openConversation(conv.id)}
                    className="min-w-0 flex-1 truncate text-left"
                  >
                    {conv.title}
                  </button>
                )}
                <div className="flex shrink-0 items-center gap-0.5 opacity-70 group-hover:opacity-100">
                  <button
                    type="button"
                    aria-label={`Rename ${conv.title}`}
                    onClick={() => {
                      setRenamingId(conv.id);
                      setRenameText(conv.title);
                    }}
                    className="rounded p-1 hover:bg-surface"
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${conv.title}`}
                    onClick={() => handleDelete(conv.id)}
                    className="rounded p-1 text-danger hover:bg-surface"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>

        {alertsRes.data?.alerts?.length > 0 && (
          <div className="space-y-1.5 border-t border-line pt-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-primary">
              <AlertTriangle size={13} /> Proactive alerts
            </p>
            {alertsRes.data.alerts.map((a) => (
              <Link
                key={a.key}
                to={businessPath(businessId, a.actionPath)}
                className="block rounded-ui bg-surface-2 px-2.5 py-2 text-xs hover:text-primary"
              >
                <p className="font-medium">{a.title}</p>
                <p className="mt-0.5 text-[11px] text-muted">{a.detail}</p>
              </Link>
            ))}
          </div>
        )}
      </Card>

      {/* Main ChatGPT-Style Conversational Stream */}
      <Card className="flex min-w-0 flex-col p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <div>
            <h2 className="font-head text-[17px] leading-snug font-semibold">
              Owner Business Copilot
            </h2>
            <p className="text-xs text-muted">
              Ask anything about sales, profit, orders, inventory, customers, or inbox — in English,
              Bangla, or Banglish.
            </p>
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer font-medium text-primary">
              {from && to ? `${from} – ${to}` : 'Date range · Auto'}
            </summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <Field label="From">
                {(ids) => (
                  <Input
                    {...ids}
                    type="date"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                )}
              </Field>
              <Field label="Through">
                {(ids) => (
                  <Input {...ids} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                )}
              </Field>
            </div>
          </details>
        </div>

        <div className="my-4 min-h-[320px] space-y-3" aria-live="polite">
          {loadingThread && <Skeleton className="h-40" />}

          {!loadingThread && messages.length === 0 && (
            <div className="space-y-4 py-6">
              <p className="text-sm text-muted">
                Start a conversation or choose a suggested business question:
              </p>
              <div className="flex flex-wrap gap-2">
                {suggestions
                  .filter((s) => !/profit/i.test(s) || canOpen(role, 'finance'))
                  .map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendQuestion(q)}
                      className="min-h-10 cursor-pointer rounded-ui border border-line px-3 py-1.5 text-left text-[13px] hover:bg-surface-2"
                    >
                      {q}
                    </button>
                  ))}
              </div>
            </div>
          )}

          {messages.map((msg, idx) =>
            msg.role === 'user' ? (
              <div key={msg.id ?? idx} className="flex justify-end">
                <div className="max-w-[85%] rounded-ui bg-primary px-3.5 py-2.5 text-sm text-white">
                  {msg.content}
                </div>
              </div>
            ) : (
              <AssistantMessage
                key={msg.id ?? idx}
                message={msg}
                businessId={businessId}
                busy={pending}
                onFollowUp={(fq) => sendQuestion(fq)}
                onRegenerate={
                  idx === messages.length - 1 && lastUserPrompt
                    ? () => sendQuestion(lastUserPrompt)
                    : null
                }
              />
            ),
          )}

          {pending && (
            <p role="status" className="text-xs text-muted">
              Analyzing authorized business records…
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div ref={bottomRef} />
        </div>

        <form
          className="flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            sendQuestion();
          }}
        >
          <div className="min-w-0 flex-1">
            <Textarea
              aria-label="Ask Business Copilot"
              rows={2}
              maxLength={600}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendQuestion();
                }
              }}
              placeholder="Ask about sales, profit, pending orders, stock, customers, or comparisons…"
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            disabled={!question.trim()}
            loading={pending}
            icon={<Send size={15} />}
          >
            Ask AI
          </Button>
        </form>
      </Card>
    </div>
  );
}
