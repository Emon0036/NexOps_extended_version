import { Mail } from 'lucide-react';
import { useState } from 'react';
import { useBusiness } from '../../app/businessContext.js';
import { useResource } from '../../shared/lib/useResource.js';
import { Badge } from '../../shared/ui/Badge.jsx';
import { Button } from '../../shared/ui/Button.jsx';
import { Card, PageHeader } from '../../shared/ui/Card.jsx';
import { Modal } from '../../shared/ui/Dialog.jsx';
import { Field, Textarea } from '../../shared/ui/form.jsx';
import { EmptyState } from '../../shared/ui/states.jsx';
import { useToast } from '../../shared/ui/Toast.jsx';
import { describeAuthError } from '../auth/authErrors.js';
import {
  deleteContactMessage,
  listContactMessages,
  replyToContactMessage,
  setContactMessageStatus,
} from '../storefront/marketingApi.js';
import { Loaded } from '../storefront/PanelParts.jsx';

const when = (date) =>
  new Date(date).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const DELIVERY = {
  sent: ['success', 'Sent'],
  failed: ['danger', 'Not delivered'],
  skipped: ['danger', 'Not sent'],
};

function ReplyForm({ businessId, message, onSent, onClose }) {
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      onSent(await replyToContactMessage(businessId, message.id, reply.trim()));
    } catch (failure) {
      const { message: text, fields } = describeAuthError(failure);
      setError(fields.reply ?? text);
      setPending(false);
    }
  }
  return (
    <form onSubmit={submit} noValidate className="mt-3 grid max-w-[75ch] gap-2">
      <Field
        label={`Reply to ${message.name}`}
        error={error}
        hint={`Sent by email to ${message.email}. Their answer comes to your own mailbox, not here.`}
      >
        {(ids) => (
          <Textarea
            {...ids}
            maxLength={4000}
            value={reply}
            onChange={(event) => setReply(event.target.value)}
          />
        )}
      </Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary" loading={pending}>
          Send reply
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Messages from the store's contact form. Answers go out by email. */
export function ContactInbox() {
  const { business, role } = useBusiness();
  const canDelete = ['owner', 'manager'].includes(role);
  const canReply = role !== 'viewer';
  const [replying, setReplying] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const { toast } = useToast();
  const resource = useResource(`contact-messages:${business.id}`, (s) =>
    listContactMessages(business.id, s),
  );

  async function mark(message, status) {
    try {
      resource.setData(await setContactMessageStatus(business.id, message.id, status));
    } catch (e) {
      toast({ title: describeAuthError(e).message, tone: 'error' });
    }
  }

  async function remove() {
    try {
      resource.setData(await deleteContactMessage(business.id, deleting.id));
      setDeleting(null);
    } catch (e) {
      toast({ title: describeAuthError(e).message, tone: 'error' });
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
      <PageHeader title="Contact messages" desc="Sent from your store's contact page." />
      <Loaded resource={resource} what="Messages">
        {({ messages }) => (
          <Card className="overflow-hidden">
            {messages.length === 0 ? (
              <EmptyState
                icon={<Mail />}
                title="No messages yet"
                body="Messages sent from your store's contact page appear here."
              />
            ) : (
              <ul className="m-0 list-none p-0" aria-label="Contact messages">
                {messages.map((message) => (
                  <li key={message.id} className="border-t border-line px-5 py-4 first:border-t-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 text-[13px] font-semibold break-words">
                        {message.name}
                      </p>
                      <a
                        className="min-w-0 text-[13px] break-all text-primary hover:underline"
                        href={`mailto:${message.email}`}
                      >
                        {message.email}
                      </a>
                      <Badge>Website contact</Badge>
                      {message.status === 'new' && <Badge tone="warning">New</Badge>}
                    </div>
                    {(message.subject || message.orderNumber || message.phone) && (
                      <p className="mt-1 text-[13px] break-words">
                        {message.subject && <strong>{message.subject}</strong>}
                        <span className="text-muted">
                          {message.orderNumber && ` Order ${message.orderNumber}`}
                          {message.phone && ` Phone ${message.phone}`}
                        </span>
                      </p>
                    )}
                    <p className="mt-2 max-w-[75ch] text-[13px] break-words whitespace-pre-line">
                      {message.message}
                    </p>
                    {message.replies?.map((reply) => {
                      const [tone, label] = DELIVERY[reply.delivery] ?? ['info', 'Sending'];
                      return (
                        <div
                          key={reply.id}
                          className="mt-3 max-w-[75ch] rounded-ui bg-surface-2 p-3 text-[13px]"
                        >
                          <p className="break-words whitespace-pre-line">{reply.text}</p>
                          <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                            {reply.author ?? 'Your team'}, {when(reply.date)}
                            <Badge tone={tone}>{label}</Badge>
                          </p>
                        </div>
                      );
                    })}
                    {replying === message.id && (
                      <ReplyForm
                        businessId={business.id}
                        message={message}
                        onClose={() => setReplying(null)}
                        onSent={(data) => {
                          resource.setData(data);
                          setReplying(null);
                        }}
                      />
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      <span className="text-xs text-muted">{when(message.date)}</span>
                      {canReply && replying !== message.id && (
                        <Button size="sm" onClick={() => setReplying(message.id)}>
                          Reply
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => mark(message, message.status === 'new' ? 'done' : 'new')}
                      >
                        {message.status === 'new' ? 'Mark as done' : 'Reopen'}
                      </Button>
                      {canDelete && (
                        <Button size="sm" variant="ghost" onClick={() => setDeleting(message)}>
                          Delete
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </Loaded>
      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Delete this message?"
        desc="The message and the sender’s contact details are removed for good."
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>Keep message</Button>
            <Button variant="danger" onClick={remove}>
              Delete message
            </Button>
          </>
        }
      />
    </div>
  );
}
