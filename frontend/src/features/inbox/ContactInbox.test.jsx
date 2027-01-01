import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { mockApi } from '../../test/mockApi.js';
import { renderRoute } from '../../test/renderRoute.jsx';

const message = {
  id: '5',
  name: 'Karim',
  email: 'karim@example.test',
  phone: '01711000999',
  subject: 'Is it in stock?',
  orderNumber: 'NX-77',
  message: 'Is the rose oud back?',
  status: 'new',
  date: '2027-01-01T06:00:00Z',
  replies: [],
};
const PATH = '/businesses/101/storefront/contact-messages';

it('shows a website message with its details and answers it by email', async () => {
  const user = userEvent.setup();
  const sent = [];
  mockApi({
    routes: {
      [`GET ${PATH}`]: () => [200, { messages: [message] }],
      [`POST ${PATH}/5/reply`]: ({ body }) => {
        sent.push(body);
        const reply = {
          id: '1',
          text: body.reply,
          author: 'Rafiq Islam',
          date: '2027-01-01T07:00:00Z',
          delivery: 'failed',
        };
        return [200, { messages: [{ ...message, status: 'done', replies: [reply] }] }];
      },
    },
  });
  renderRoute('/app/101/inbox?channel=contact');
  expect(await screen.findByText('Is it in stock?')).toBeInTheDocument();
  expect(screen.getByText(/Order NX-77/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Reply' }));
  await user.type(screen.getByLabelText('Reply to Karim'), 'Yes, since today.');
  await user.click(screen.getByRole('button', { name: 'Send reply' }));
  expect(await screen.findByText('Yes, since today.')).toBeInTheDocument();
  expect(screen.getByText('Not delivered')).toBeInTheDocument();
  expect(sent).toEqual([{ reply: 'Yes, since today.' }]);
});
