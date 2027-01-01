import { ChevronLeft } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../../shared/ui/Button.jsx';
import { Field, Input } from '../../shared/ui/form.jsx';
import { describeAuthError } from './authErrors.js';
import { FormAlert } from './FormAlert.jsx';
import { requestPasswordReset } from './recoveryApi.js';
import { emailError } from './validation.js';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    const problem = emailError(email);
    setError(problem);
    setFormError('');
    if (problem) return;
    setPending(true);
    try {
      await requestPasswordReset(email.trim());
      setSent(true);
    } catch (failure) {
      const { message, fields } = describeAuthError(failure);
      setError(fields.email ?? '');
      setFormError(message);
    }
    setPending(false);
  }

  return (
    <>
      <Link
        to="/login"
        className="mb-6 inline-flex items-center gap-1 rounded text-[13px] text-muted hover:text-fg"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Back to sign in
      </Link>
      <h1 className="font-head text-display font-semibold">
        Reset your <em className="font-accent text-primary">password</em>
      </h1>
      {sent ? (
        <div role="status" className="mt-4 grid gap-3 text-[15px]">
          <p>
            If a NexOps account uses <strong className="break-all">{email.trim()}</strong>, a reset
            link is on its way. It works once, for 30 minutes.
          </p>
          <p className="text-[13.5px] text-muted">
            Nothing after a few minutes? Check your spam folder, then try again. Accounts made in an
            online store are separate: reset those from the store’s own sign-in page.
          </p>
          <Button variant="secondary" className="justify-self-start" onClick={() => setSent(false)}>
            Use another email
          </Button>
        </div>
      ) : (
        <>
          <p className="mt-2 text-[15px] text-muted">
            Enter your account’s email. We’ll send a link to choose a new password.
          </p>
          <form className="mt-7 space-y-4" onSubmit={onSubmit} noValidate>
            <FormAlert message={formError} />
            <Field label="Email" error={error}>
              {(ids) => (
                <Input
                  {...ids}
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              )}
            </Field>
            <Button
              type="submit"
              variant="primary"
              className="h-11 w-full text-[15px]"
              disabled={pending}
            >
              {pending ? 'Sending…' : 'Send reset link'}
            </Button>
          </form>
        </>
      )}
    </>
  );
}
