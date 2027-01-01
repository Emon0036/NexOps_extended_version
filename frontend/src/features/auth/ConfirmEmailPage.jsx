import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useLinkToken } from '../../shared/lib/useLinkToken.js';
import { useAuth } from './authContext.js';
import { describeAuthError } from './authErrors.js';
import { confirmAlertAddress, verifyEmail } from './recoveryApi.js';

const KINDS = {
  account: {
    confirm: verifyEmail,
    done: 'Your email is confirmed',
    body: 'Thanks. We can now send you store alerts and help you back in if you forget your password.',
  },
  alerts: {
    confirm: confirmAlertAddress,
    done: 'This address will get store alerts',
    body: 'Thanks. New orders, payments to check and customer messages will arrive here.',
  },
};

/** Opened from an emailed link: confirms a team member's address or a store's alert address. */
export default function ConfirmEmailPage({ kind }) {
  const { confirm, done, body } = KINDS[kind];
  const token = useLinkToken();
  const { user } = useAuth();
  const [state, setState] = useState(token ? 'working' : 'failed');
  const [message, setMessage] = useState('This link is incomplete. Open the latest email we sent.');
  const started = useRef(false);

  useEffect(() => {
    // The link works once, so a repeated effect must not use it again.
    if (!token || started.current) return;
    started.current = true;
    confirm(token).then(
      () => setState('done'),
      (error) => {
        setMessage(describeAuthError(error).message);
        setState('failed');
      },
    );
  }, [token, confirm]);

  return (
    <>
      <h1 className="font-head text-display font-semibold">
        {{ working: 'Confirming…', done, failed: 'This link didn’t work' }[state]}
      </h1>
      <p role={state === 'failed' ? 'alert' : 'status'} className="mt-3 text-[15px] text-muted">
        {{ working: 'One moment.', done: body, failed: message }[state]}
      </p>
      {state !== 'working' && (
        <Link
          to={user ? '/businesses' : '/login'}
          className="mt-6 inline-block font-bold text-primary hover:underline"
        >
          {user ? 'Go to your businesses' : 'Sign in'}
        </Link>
      )}
    </>
  );
}
