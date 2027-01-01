import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockApi } from '../../test/mockApi.js';
import { renderRoute } from '../../test/renderRoute.jsx';

const TOKEN = 'a'.repeat(43);
const invalid = [400, { error: { code: 'INVALID_TOKEN', message: 'This link has expired.' } }];

describe('forgotten password', () => {
  it('gives the same answer whether or not the account exists', async () => {
    const user = userEvent.setup();
    const sent = [];
    mockApi({
      user: null,
      routes: {
        'POST /auth/password/forgot': ({ body }) => {
          sent.push(body);
          return [202, { received: true }];
        },
      },
    });
    renderRoute('/forgot-password');
    await user.click(await screen.findByRole('button', { name: 'Send reset link' }));
    expect(screen.getByText('Enter your email address.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Email'), 'rafiq@example.com');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText(/If a NexOps account uses/)).toBeInTheDocument();
    expect(sent).toEqual([{ email: 'rafiq@example.com' }]);
  });

  it('saves a new password with the token from the link, then goes to sign-in', async () => {
    const user = userEvent.setup();
    const sent = [];
    mockApi({
      user: null,
      routes: {
        'POST /auth/password/reset': ({ body }) => {
          sent.push(body);
          return [204];
        },
      },
    });
    const { router } = renderRoute(`/reset-password#token=${TOKEN}`);
    await user.type(await screen.findByLabelText('New password'), 'a long new phrase');
    await user.type(screen.getByLabelText('Confirm new password'), 'something else');
    await user.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(screen.getByText('The passwords do not match.')).toBeInTheDocument();
    expect(sent).toEqual([]);
    await user.clear(screen.getByLabelText('Confirm new password'));
    await user.type(screen.getByLabelText('Confirm new password'), 'a long new phrase');
    await user.click(screen.getByRole('button', { name: 'Save new password' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(sent).toEqual([{ token: TOKEN, password: 'a long new phrase' }]);
  });

  it('offers a new link when the old one has expired or is incomplete', async () => {
    const user = userEvent.setup();
    mockApi({ user: null, routes: { 'POST /auth/password/reset': () => invalid } });
    const { unmount } = renderRoute(`/reset-password#token=${TOKEN}`);
    await user.type(await screen.findByLabelText('New password'), 'a long new phrase');
    await user.type(screen.getByLabelText('Confirm new password'), 'a long new phrase');
    await user.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This link has expired.');
    expect(screen.getByRole('link', { name: 'Request a new link' })).toBeInTheDocument();
    unmount();
    renderRoute('/reset-password');
    expect(await screen.findByText(/This link is incomplete/)).toBeInTheDocument();
  });
});

describe('confirming an email address', () => {
  it('confirms once, for staff and for store alerts', async () => {
    const calls = [];
    mockApi({
      user: null,
      routes: {
        'POST /auth/email/verify': ({ body }) => [204, void calls.push(['staff', body.token])],
        'POST /email-address/confirm': ({ body }) => {
          calls.push(['alerts', body.token]);
          return [200, { confirmed: true }];
        },
      },
    });
    const { unmount } = renderRoute(`/verify-email#token=${TOKEN}`);
    expect(
      await screen.findByRole('heading', { name: 'Your email is confirmed' }),
    ).toBeInTheDocument();
    unmount();
    renderRoute(`/confirm-address#token=${TOKEN}`);
    expect(
      await screen.findByRole('heading', { name: /will get store alerts/ }),
    ).toBeInTheDocument();
    expect(calls).toEqual([
      ['staff', TOKEN],
      ['alerts', TOKEN],
    ]);
  });

  it('says so when the link no longer works', async () => {
    mockApi({ user: null, routes: { 'POST /auth/email/verify': () => invalid } });
    renderRoute(`/verify-email#token=${TOKEN}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('This link has expired.');
  });
});
