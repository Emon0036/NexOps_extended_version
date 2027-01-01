import { sendContactMessage } from './contentApi.js';
import { useStore } from './StoreContext.js';
import { Done, Failure, Honeypot, TextField } from './PublicFields.jsx';
import { usePublicForm } from './usePublicForm.js';

export function ContactForm() {
  const { store, slug } = useStore();
  const form = usePublicForm(
    { name: '', email: '', phone: '', subject: '', orderNumber: '', message: '', website: '' },
    (values) => sendContactMessage(slug, values),
    ({ subject }) => (subject.trim() ? {} : { subject: 'Enter a subject.' }),
  );
  return (
    <section aria-labelledby="message-heading" className="n-panel mt-7">
      <h2 id="message-heading" className="s-head text-2xl">
        Send a message
      </h2>
      <p className="s-muted mt-2 text-sm">
        Only the {store.name} team sees it, and replies by email.
      </p>
      <div className="mt-6 max-w-xl">
        {form.result ? (
          <Done>Your message has reached {store.name}.</Done>
        ) : (
          <form onSubmit={form.submit} className="grid gap-4" noValidate>
            <TextField
              label="Your name"
              autoComplete="name"
              value={form.values.name}
              onChange={form.set('name')}
              error={form.errors.name}
              required
            />
            <TextField
              label="Email address"
              type="email"
              autoComplete="email"
              value={form.values.email}
              onChange={form.set('email')}
              error={form.errors.email}
              required
            />
            <TextField
              label="Phone (optional)"
              type="tel"
              autoComplete="tel"
              maxLength={24}
              value={form.values.phone}
              onChange={form.set('phone')}
              error={form.errors.phone}
            />
            <TextField
              label="Subject"
              maxLength={120}
              value={form.values.subject}
              onChange={form.set('subject')}
              error={form.errors.subject}
              required
            />
            <TextField
              label="Order number (optional)"
              maxLength={40}
              autoComplete="off"
              value={form.values.orderNumber}
              onChange={form.set('orderNumber')}
              error={form.errors.orderNumber}
            />
            <TextField
              label="Message"
              multiline
              maxLength={2000}
              value={form.values.message}
              onChange={form.set('message')}
              error={form.errors.message}
              required
            />
            <Honeypot value={form.values.website} onChange={form.set('website')} />
            <Failure>{form.failure}</Failure>
            <button type="submit" className="s-btn justify-self-start" disabled={form.busy}>
              {form.busy ? 'Sending…' : 'Send message'}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
