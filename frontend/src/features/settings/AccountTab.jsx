import { useState } from 'react';
import { useAuth } from '../auth/authContext.js';
import { describeAuthError } from '../auth/authErrors.js';
import { FormAlert } from '../auth/FormAlert.jsx';
import { getEmailStatus, resendVerification } from '../auth/recoveryApi.js';
import { emailError, passwordError } from '../auth/validation.js';
import { useResource } from '../../shared/lib/useResource.js';
import { Badge } from '../../shared/ui/Badge.jsx';
import { Button } from '../../shared/ui/Button.jsx';
import { Card, CardHeader } from '../../shared/ui/Card.jsx';
import { Field, Input } from '../../shared/ui/form.jsx';
import { useToast } from '../../shared/ui/Toast.jsx';

const EMPTY = { currentPassword: '', newPassword: '', confirmPassword: '' };

/** Name and sign-in email. A new email needs the password, which is asked for only then. */
function ProfileForm({ user }) {
  const { updateProfile } = useAuth();
  const { toast } = useToast();
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const nameChanged = name.trim() !== user.name;
  const emailChanged = email.trim().toLowerCase() !== user.email;
  const changed = nameChanged || emailChanged;

  function cancel() {
    setName(user.name);
    setEmail(user.email);
    setPassword('');
    setErrors({});
    setFormError('');
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (!changed) return;
    const next = {
      name: name.trim() ? '' : 'Enter your name.',
      email: emailChanged ? emailError(email) : '',
      currentPassword: emailChanged && !password ? 'Enter your password to change the email.' : '',
    };
    setErrors(next);
    setFormError('');
    if (Object.values(next).some(Boolean)) return;

    setPending(true);
    try {
      await updateProfile({
        ...(nameChanged && { name: name.trim() }),
        ...(emailChanged && { email: email.trim(), currentPassword: password }),
      });
      setName(name.trim());
      setEmail(email.trim().toLowerCase());
      toast(
        emailChanged
          ? { title: 'Email changed', body: 'Use the new email the next time you sign in.' }
          : { title: 'Name changed' },
      );
    } catch (error) {
      const { message, fields } = describeAuthError(error);
      setErrors(fields);
      setFormError(message);
    } finally {
      setPassword('');
      setPending(false);
    }
  }

  return (
    <form className="grid gap-4 px-5 pb-5 sm:grid-cols-2" onSubmit={onSubmit} noValidate>
      {formError && (
        <div className="sm:col-span-2">
          <FormAlert message={formError} />
        </div>
      )}
      <Field label="Full name" error={errors.name}>
        {(ids) => (
          <Input
            {...ids}
            autoComplete="name"
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Field label="Email" error={errors.email} hint="You sign in with this email.">
        {(ids) => (
          <Input
            {...ids}
            type="email"
            autoComplete="email"
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        )}
      </Field>
      {emailChanged && (
        <div className="sm:col-span-2">
          <Field
            label="Your password"
            error={errors.currentPassword}
            hint="Needed to change your email. You will confirm the new address from a link."
          >
            {(ids) => (
              <Input
                {...ids}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            )}
          </Field>
        </div>
      )}
      <div className="flex justify-end gap-2 sm:col-span-2">
        {changed && (
          <Button onClick={cancel} disabled={pending}>
            Cancel
          </Button>
        )}
        <Button type="submit" variant="primary" disabled={!changed || pending}>
          {pending ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}

function ChangePasswordForm() {
  const { changePassword } = useAuth();
  const { toast } = useToast();
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const update = (key) => (event) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  async function onSubmit(event) {
    event.preventDefault();
    const next = {
      currentPassword: form.currentPassword ? '' : 'Enter your current password.',
      newPassword: passwordError(form.newPassword),
      confirmPassword:
        form.confirmPassword === form.newPassword ? '' : 'The new passwords do not match.',
    };
    setErrors(next);
    setFormError('');
    if (Object.values(next).some(Boolean)) return;

    setPending(true);
    try {
      await changePassword({
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      });
      setForm(EMPTY);
      toast({ title: 'Password changed', body: 'Your other devices were signed out.' });
    } catch (error) {
      const { message, fields } = describeAuthError(error);
      setErrors(fields);
      setFormError(message);
      setForm(EMPTY);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="grid gap-4 px-5 pb-5 sm:grid-cols-3" onSubmit={onSubmit} noValidate>
      <div className="sm:col-span-3">
        <FormAlert message={formError} />
      </div>
      <Field label="Current password" error={errors.currentPassword}>
        {(ids) => (
          <Input
            {...ids}
            type="password"
            autoComplete="current-password"
            value={form.currentPassword}
            onChange={update('currentPassword')}
          />
        )}
      </Field>
      <Field label="New password" error={errors.newPassword} hint="At least 10 characters.">
        {(ids) => (
          <Input
            {...ids}
            type="password"
            autoComplete="new-password"
            value={form.newPassword}
            onChange={update('newPassword')}
          />
        )}
      </Field>
      <Field label="Confirm new password" error={errors.confirmPassword}>
        {(ids) => (
          <Input
            {...ids}
            type="password"
            autoComplete="new-password"
            value={form.confirmPassword}
            onChange={update('confirmPassword')}
          />
        )}
      </Field>
      <div className="flex justify-end sm:col-span-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Changing…' : 'Change password'}
        </Button>
      </div>
    </form>
  );
}

/** Whether the sign-in address is confirmed; store alerts only go to a confirmed one. */
function EmailStatus({ user }) {
  const { toast } = useToast();
  const [pending, setPending] = useState(false);
  const status = useResource(`email-status:${user.id}:${user.email}`, getEmailStatus);
  if (status.status !== 'ready') return null;
  const { confirmed, available } = status.data;

  async function resend() {
    setPending(true);
    try {
      await resendVerification();
      toast({ title: 'Confirmation email sent', body: 'Open the link in it within 48 hours.' });
    } catch (error) {
      toast({ title: describeAuthError(error).message, tone: 'error' });
    }
    setPending(false);
  }

  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-4 text-[13px]">
      <Badge tone={confirmed ? 'success' : 'warning'} dot>
        {confirmed ? 'Email confirmed' : 'Email not confirmed'}
      </Badge>
      {!confirmed && (
        <>
          <p className="min-w-0 flex-1 text-muted">
            {available
              ? 'Confirm it to receive store alerts.'
              : 'This server does not send email yet, so it cannot be confirmed now.'}
          </p>
          {available && (
            <Button size="sm" loading={pending} onClick={resend}>
              Send confirmation email
            </Button>
          )}
        </>
      )}
    </div>
  );
}

/** The signed-in user's own account. Unlike the other tabs, this one is live. */
export function AccountTab() {
  const { user, logoutAll } = useAuth();
  const { toast } = useToast();

  async function signOutEverywhere() {
    try {
      // The route guard moves to /login once the session has ended.
      await logoutAll();
    } catch (error) {
      toast({ title: 'Could not sign out', body: describeAuthError(error).message, tone: 'error' });
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Your account" desc="Sign-in details" />
        {user && <ProfileForm key={user.id} user={user} />}
        {user && <EmailStatus user={user} />}
      </Card>
      <Card>
        <CardHeader title="Change password" desc="Signs you out on every other device" />
        <ChangePasswordForm />
      </Card>
      <Card>
        <CardHeader title="Sessions" desc="Sign out of NexOps on every browser and device" />
        <div className="flex justify-end px-5 pb-5">
          <Button onClick={signOutEverywhere}>Sign out of all devices</Button>
        </div>
      </Card>
    </div>
  );
}
