import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useLinkToken } from '../../shared/lib/useLinkToken.js';
import { Button } from '../../shared/ui/Button.jsx';
import { Field, Input } from '../../shared/ui/form.jsx';
import { useToast } from '../../shared/ui/Toast.jsx';
import { useAuth } from './authContext.js';
import { describeAuthError } from './authErrors.js';
import { FormAlert } from './FormAlert.jsx';
import { resetPassword } from './recoveryApi.js';
import { passwordError } from './validation.js';

const NEW_LINK = (
  <Link to="/forgot-password" className="font-bold text-primary hover:underline">
    Request a new link
  </Link>
);

export default function ResetPasswordPage() {
  const token = useLinkToken();
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const update = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }));

  async function onSubmit(event) {
    event.preventDefault();
    const next = {
      password: passwordError(form.password),
      confirm: form.confirm === form.password ? '' : 'The passwords do not match.',
    };
    setErrors(next);
    setFormError('');
    if (next.password || next.confirm) return;
    setPending(true);
    try {
      await resetPassword(token, form.password);
    } catch (error) {
      const { message, fields } = describeAuthError(error);
      setErrors(fields);
      setFormError(message);
      setPending(false);
      return;
    }
    // The server ended every session. If this browser had one, forget it here too.
    if (user) await logout().catch(() => {});
    toast({ title: 'Password changed', body: 'Sign in with your new password.' });
    navigate('/login', { replace: true });
  }

  return (
    <>
      <h1 className="font-head text-display font-semibold">
        Choose a new <em className="font-accent text-primary">password</em>
      </h1>
      {!token ? (
        <p className="mt-3 text-[15px]">This link is incomplete. {NEW_LINK}</p>
      ) : (
        <form className="mt-7 space-y-4" onSubmit={onSubmit} noValidate>
          <FormAlert message={formError} />
          {formError && <p className="text-[13px]">{NEW_LINK}</p>}
          <Field label="New password" error={errors.password} hint="At least 10 characters.">
            {(ids) => (
              <Input
                {...ids}
                type="password"
                autoComplete="new-password"
                value={form.password}
                onChange={update('password')}
              />
            )}
          </Field>
          <Field label="Confirm new password" error={errors.confirm}>
            {(ids) => (
              <Input
                {...ids}
                type="password"
                autoComplete="new-password"
                value={form.confirm}
                onChange={update('confirm')}
              />
            )}
          </Field>
          <p className="text-[13px] text-muted">
            Every device that is signed in to this account will be signed out.
          </p>
          <Button
            type="submit"
            variant="primary"
            className="h-11 w-full text-[15px]"
            disabled={pending}
          >
            {pending ? 'Saving…' : 'Save new password'}
          </Button>
        </form>
      )}
    </>
  );
}
