import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUp,
  Calendar,
  Check,
  Copy,
  Download,
  MessageSquare,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { businessPath } from '../../app/navigation.js';
import { canOpen } from '../../app/permissions.js';
import { useResource } from '../../shared/lib/useResource.js';
import { Button } from '../../shared/ui/Button.jsx';
import { Input } from '../../shared/ui/form.jsx';
import { Skeleton } from '../../shared/ui/states.jsx';
import {
  chatWithCopilot,
  deleteCopilotConversation,
  getCopilotMessages,
  getProactiveAlerts,
  listCopilotConversations,
  renameCopilotConversation,
} from './aiApi.js';

const STARTER_CARDS = [
  {
    icon: TrendingUp,
    title: 'Sales & Profit',
    prompt: 'What was my net operating profit this month?',
    area: 'finance',
  },
  {
    icon: ShoppingBag,
    title: 'Pending Orders',
    prompt: 'How many orders are pending right now?',
    area: 'orders',
  },
  {
    icon: Package,
    title: 'Inventory Alerts',
    prompt: 'Which products are running out of stock?',
    area: 'inventory',
  },
  {
    icon: MessageSquare,
    title: 'Customer Inbox',
    prompt: 'How many customers are waiting for a reply?',
    area: 'inbox',
  },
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
    <div className="rounded-xl border border-line bg-surface-2/70 p-4">
      <p className="text-xs font-medium text-muted">
        {chart.title} ({chart.unit})
      </p>
      <div className="mt-3 space-y-2.5">
        {chart.points.map((pt, i) => {
          const pct = Math.max(4, Math.round((Math.abs(Number(pt.value) || 0) / max) * 100));
          return (
            <div key={i} className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-muted">{pt.label}</span>
                <span className="font-semibold tabular-nums">
                  {Number(pt.value).toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{' '}
                  {chart.unit}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FormattedText({ text }) {
  const blocks = String(text ?? '')
    .split(/\n{2,}/)
    .filter(Boolean);

  const renderInline = (line) =>
    line.split(/(\*\*[^*]+\*\*)/g).map((part, j) =>
      part.startsWith('**') && part.endsWith('**') ? (
        <strong key={j} className="font-semibold text-fg">
          {part.slice(2, -2)}
        </strong>
      ) : (
        part
      ),
    );

  return (
    <div className="space-y-3 text-[15px] leading-7 text-fg/95">
      {blocks.map((block, idx) => {
        if (block.startsWith('### ')) {
          return (
            <h4 key={idx} className="pt-1 font-head text-[15px] font-semibold text-fg">
              {block.slice(4)}
            </h4>
          );
        }
        const lines = block.split('\n').filter(Boolean);
        const isNumbered = lines.length > 1 && lines.every((l) => /^\d+\.\s+/.test(l));
        if (isNumbered) {
          return (
            <ol key={idx} className="list-decimal space-y-1.5 pl-5">
              {lines.map((l, li) => (
                <li key={li} className="wrap-anywhere">
                  {renderInline(l.replace(/^\d+\.\s+/, ''))}
                </li>
              ))}
            </ol>
          );
        }
        const isBullets = lines.length > 1 && lines.every((l) => /^[-•*]\s+/.test(l));
        if (isBullets) {
          return (
            <ul key={idx} className="list-disc space-y-1.5 pl-5">
              {lines.map((l, li) => (
                <li key={li} className="wrap-anywhere">
                  {renderInline(l.replace(/^[-•*]\s+/, ''))}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={idx} className="whitespace-pre-line wrap-anywhere">
            {renderInline(block)}
          </p>
        );
      })}
    </div>
  );
}

function AssistantTurn({ message, businessId, onFollowUp, onRegenerate, busy }) {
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
      // Clipboard unavailable.
    }
  }

  function downloadMarkdown() {
    const md = [
      `# ${payload.metadata?.businessName ?? 'Business'} — NexOps AI Report`,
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
    a.download = `nexops-ai-report-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex items-start gap-3.5">
      <div
        aria-hidden="true"
        className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-primary/15 text-primary ring-1 ring-primary/25"
      >
        <Sparkles size={16} />
      </div>

      <div className="min-w-0 flex-1 space-y-4">
        {/* Subtle context header */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="font-semibold text-fg">NexOps AI</span>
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
            <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11px] font-medium">
              {KIND_BADGE[payload.metadata.dataKind]}
            </span>
          )}
        </div>

        {/* Main natural-language answer */}
        <FormattedText text={text} />

        {/* Compact KPI strip */}
        {payload.kpis?.length > 0 && (
          <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {payload.kpis.map((kpi, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-line bg-surface-2/70 px-3.5 py-2.5"
              >
                <dt className="flex items-center justify-between gap-1 text-[11px] text-muted">
                  <span>{kpi.label}</span>
                  {kpi.kind && KIND_BADGE[kpi.kind] && (
                    <span className="text-[10px] opacity-75">{KIND_BADGE[kpi.kind]}</span>
                  )}
                </dt>
                <dd className="mt-1 text-base font-semibold tabular-nums wrap-anywhere">
                  {kpi.value}
                </dd>
              </div>
            ))}
          </dl>
        )}

        {/* Comparison Chart */}
        {payload.chart && <BarChart chart={payload.chart} />}

        {/* Responsive Data Tables */}
        {payload.tables?.length > 0 &&
          payload.tables.map((tbl, tIdx) => (
            <div key={tIdx} className="overflow-x-auto rounded-xl border border-line bg-surface">
              {tbl.title && (
                <div className="border-b border-line bg-surface-2/60 px-3.5 py-2 text-xs font-semibold">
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
                        className={`px-3.5 py-2 font-medium ${cIdx === 0 ? 'text-left' : 'text-right'}`}
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tbl.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="border-t border-line/70 hover:bg-surface-2/40">
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className={`px-3.5 py-2 ${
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

        {/* Honest limitations / notes */}
        {payload.limitations?.length > 0 && (
          <div className="space-y-1 rounded-xl border border-line/80 bg-surface-2/50 px-3.5 py-2.5 text-xs text-muted">
            {payload.limitations.map((lim, i) => (
              <p key={i}>{lim}</p>
            ))}
          </div>
        )}

        {/* Authorized Navigation Actions */}
        {payload.actions?.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {payload.actions.map((act, i) => (
              <Link
                key={i}
                to={businessPath(businessId, act.path)}
                className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/20"
              >
                {act.label} <ArrowRight size={13} />
              </Link>
            ))}
          </div>
        )}

        {/* Gemini-style subtle footer toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-muted">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={copyText}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 transition-colors hover:bg-surface-2 hover:text-fg"
              aria-label="Copy response"
            >
              {copied ? <Check size={14} className="text-success" /> : <Copy size={14} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={downloadMarkdown}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 transition-colors hover:bg-surface-2 hover:text-fg"
              aria-label="Download report"
            >
              <Download size={14} />
              <span>Export</span>
            </button>
            {onRegenerate && (
              <button
                type="button"
                disabled={busy}
                onClick={onRegenerate}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40"
                aria-label="Regenerate response"
              >
                <RotateCcw size={14} />
                <span>Regenerate</span>
              </button>
            )}
          </div>
          {payload.sources?.length > 0 && (
            <span className="text-[11px] opacity-80">Sources: {payload.sources.join(' · ')}</span>
          )}
        </div>

        {/* Clickable Follow-up Suggestions */}
        {payload.followUps?.length > 0 && onFollowUp && (
          <div className="flex flex-wrap gap-2 pt-1">
            {payload.followUps.map((fq, i) => (
              <button
                key={i}
                type="button"
                disabled={busy}
                onClick={() => onFollowUp(fq)}
                className="cursor-pointer rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-fg/90 transition-colors hover:border-primary/40 hover:bg-surface-2 disabled:opacity-50"
              >
                {fq}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function CopilotChat({ businessId, role }) {
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const seqRef = useRef(0);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [question, setQuestion] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [dateOpen, setDateOpen] = useState(false);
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
  }, [messages.length, pending]);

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
    requestAnimationFrame(() => inputRef.current?.focus());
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
    setDateOpen(false);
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
  const visibleStarters = STARTER_CARDS.filter((c) => canOpen(role, c.area));

  return (
    <div className="flex min-h-[calc(100vh-14rem)] overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
      {/* Collapsible Gemini-style History Rail */}
      {sidebarOpen && (
        <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-surface-2/40 p-3 lg:flex">
          <div className="flex items-center justify-between gap-2 pb-3">
            <button
              type="button"
              onClick={startNewChat}
              className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-full border border-line bg-surface px-3.5 py-2 text-[13px] font-medium transition-colors hover:border-primary/40 hover:bg-surface-2"
            >
              <Plus size={15} className="text-primary" />
              <span>New chat</span>
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="rounded-full p-2 text-muted transition-colors hover:bg-surface-2 hover:text-fg"
              aria-label="Hide chat history"
            >
              <PanelLeftClose size={16} />
            </button>
          </div>

          <div className="flex items-center justify-between px-2 pb-1.5">
            <span className="text-[11px] font-semibold tracking-wide text-muted uppercase">
              Recent
            </span>
            <button
              type="button"
              onClick={convList.reload}
              className="rounded-full p-1 text-muted hover:bg-surface-2 hover:text-fg"
              aria-label="Refresh conversations"
            >
              <RefreshCw size={12} />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
            {convList.status === 'loading' && <Skeleton className="h-24" />}
            {convList.data?.conversations?.length === 0 && (
              <p className="px-2 py-3 text-xs text-muted">
                Your recent Copilot conversations will appear here.
              </p>
            )}
            <ul className="space-y-0.5">
              {(convList.data?.conversations ?? []).map((conv) => (
                <li
                  key={conv.id}
                  className={`group flex items-center justify-between gap-1 rounded-xl px-2.5 py-2 text-[13px] transition-colors ${
                    activeId === conv.id
                      ? 'bg-primary/12 font-medium text-fg'
                      : 'text-fg/85 hover:bg-surface-2'
                  }`}
                >
                  {renamingId === conv.id ? (
                    <input
                      className="w-full rounded-lg border border-primary/50 bg-surface px-2 py-0.5 text-xs focus:outline-none"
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
                      className="min-w-0 flex-1 cursor-pointer truncate text-left"
                    >
                      {conv.title}
                    </button>
                  )}
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                    <button
                      type="button"
                      aria-label={`Rename ${conv.title}`}
                      onClick={() => {
                        setRenamingId(conv.id);
                        setRenameText(conv.title);
                      }}
                      className="rounded-full p-1 hover:bg-surface"
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${conv.title}`}
                      onClick={() => handleDelete(conv.id)}
                      className="rounded-full p-1 text-danger hover:bg-surface"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {alertsRes.data?.alerts?.length > 0 && (
            <div className="mt-3 space-y-1.5 border-t border-line pt-3">
              <p className="flex items-center gap-1.5 px-1 text-[11px] font-semibold tracking-wide text-primary uppercase">
                <AlertTriangle size={12} /> Needs attention
              </p>
              {alertsRes.data.alerts.slice(0, 3).map((a) => (
                <Link
                  key={a.key}
                  to={businessPath(businessId, a.actionPath)}
                  className="block rounded-xl border border-line/70 bg-surface px-2.5 py-2 text-xs transition-colors hover:border-primary/40"
                >
                  <p className="font-medium text-fg">{a.title}</p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-muted">{a.detail}</p>
                </Link>
              ))}
            </div>
          )}
        </aside>
      )}

      {/* Centered Gemini-Style Conversation Canvas */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal top bar */}
        <div className="flex items-center justify-between gap-2 border-b border-line/60 px-4 py-2.5">
          <div className="flex items-center gap-2">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="hidden rounded-full p-1.5 text-muted transition-colors hover:bg-surface-2 hover:text-fg lg:inline-flex"
                aria-label="Show chat history"
              >
                <PanelLeftOpen size={16} />
              </button>
            )}
            <span className="inline-flex items-center gap-1.5 font-head text-sm font-semibold">
              <Sparkles size={15} className="text-primary" />
              NexOps AI Copilot
            </span>
          </div>
          <div className="flex items-center gap-2">
            {messages.length > 0 && (
              <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={startNewChat}>
                New chat
              </Button>
            )}
          </div>
        </div>

        {/* Scrollable chat feed */}
        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8" aria-live="polite">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
            {loadingThread && <Skeleton className="h-44" />}

            {/* Gemini-inspired Greeting & Starter Grid */}
            {!loadingThread && messages.length === 0 && (
              <div className="my-auto flex flex-col items-start justify-center py-8 sm:py-12">
                <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                  <Sparkles size={13} /> Business Intelligence Assistant
                </div>
                <h2 className="font-head text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
                  How can I help your business today?
                </h2>
                <p className="mt-2 max-w-xl text-sm leading-6 text-muted">
                  Ask in English, Bangla, or Banglish about sales, profit, pending orders, stock
                  alerts, customer retention, or period comparisons. Every number comes directly
                  from your authorized business records.
                </p>

                <div className="mt-6 grid w-full gap-3 sm:grid-cols-2">
                  {visibleStarters.map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.title}
                        type="button"
                        onClick={() => sendQuestion(card.prompt)}
                        className="group flex cursor-pointer flex-col items-start gap-2 rounded-2xl border border-line bg-surface-2/50 p-4 text-left transition-all hover:border-primary/40 hover:bg-surface-2"
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                          <Icon size={14} /> {card.title}
                        </span>
                        <span className="text-[13px] leading-5 text-fg/90 group-hover:text-fg">
                          {card.prompt}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  {[
                    'Compare this month with last month.',
                    'আজ কত টাকার অর্ডার এসেছে?',
                    'How can I improve profit and reduce cancellations?',
                    'Compare my authorized businesses.',
                  ].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendQuestion(q)}
                      className="cursor-pointer rounded-full border border-line px-3 py-1.5 text-xs text-muted transition-colors hover:border-primary/40 hover:bg-surface-2 hover:text-fg"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Conversation turns */}
            {messages.map((msg, idx) =>
              msg.role === 'user' ? (
                <div key={msg.id ?? idx} className="flex justify-end">
                  <div className="max-w-[82%] rounded-2xl rounded-tr-sm border border-line bg-surface-2 px-4 py-2.5 text-[15px] leading-6 text-fg">
                    {msg.content}
                  </div>
                </div>
              ) : (
                <AssistantTurn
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

            {/* Smooth Gemini-style Thinking indicator */}
            {pending && (
              <div role="status" className="flex items-center gap-3.5">
                <div className="grid size-8 shrink-0 animate-pulse place-items-center rounded-full bg-primary/20 text-primary">
                  <Sparkles size={16} />
                </div>
                <span className="text-sm text-muted">Analyzing your business records…</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger"
              >
                {error}
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* Floating Gemini-style Composer Pill */}
        <div className="px-4 pt-2 pb-4 sm:px-8">
          <div className="mx-auto w-full max-w-3xl">
            {dateOpen && (
              <div className="mb-2 flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-surface-2 p-3 text-xs">
                <label className="space-y-1">
                  <span className="block text-muted">From</span>
                  <Input
                    type="date"
                    aria-label="From date"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-muted">Through</span>
                  <Input
                    type="date"
                    aria-label="Through date"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </label>
                {(from || to) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFrom('');
                      setTo('');
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1.5 text-muted hover:bg-surface hover:text-fg"
                  >
                    <X size={13} /> Clear
                  </button>
                )}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendQuestion();
              }}
              className="rounded-2xl border border-line bg-surface-2/70 px-4 pt-3 pb-2.5 shadow-sm transition-colors focus-within:border-primary/60 focus-within:bg-surface"
            >
              <textarea
                ref={inputRef}
                aria-label="Ask Business Copilot"
                rows={1}
                maxLength={600}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendQuestion();
                  }
                }}
                placeholder="Ask NexOps AI anything about your sales, profit, orders, or stock…"
                className="max-h-36 min-h-[2.5rem] w-full resize-none bg-transparent text-[15px] leading-6 text-fg placeholder:text-muted focus:outline-none"
              />
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setDateOpen((v) => !v)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs transition-colors ${
                    from && to
                      ? 'bg-primary/15 font-medium text-primary'
                      : 'text-muted hover:bg-surface-2 hover:text-fg'
                  }`}
                >
                  <Calendar size={13} />
                  <span>{from && to ? `${from} – ${to}` : 'Date: Auto (Dhaka)'}</span>
                </button>
                <button
                  type="submit"
                  disabled={!question.trim() || pending}
                  aria-label="Send message"
                  className="grid size-9 cursor-pointer place-items-center rounded-full bg-primary text-white transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <ArrowUp size={18} />
                </button>
              </div>
            </form>
            <p className="mt-2 text-center text-[11px] text-muted">
              Read-only business intelligence · Figures come directly from your authorized records.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
