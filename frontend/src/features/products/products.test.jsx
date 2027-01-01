import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockApi, TEST_BUSINESSES } from '../../test/mockApi.js';
import { renderRoute } from '../../test/renderRoute.jsx';

const OWNED = TEST_BUSINESSES.find((b) => b.role === 'owner').id;
const AGENT_SHOP = { id: '104', name: 'Agent Shop', category: 'Fashion & Clothing', role: 'agent' };
const LIST = (id) => `GET /businesses/${id}/products`;
const UPDATE = `PATCH /businesses/${OWNED}/products/7`;

function catalog(status, id = OWNED) {
  const product = {
    id: '7',
    name: 'Blue Shirt',
    sku: 'BLUE-S',
    category: 'Shirts',
    stockQty: 4,
    price: '1250.00',
    status,
  };
  const api = mockApi({
    businesses: [...TEST_BUSINESSES, AGENT_SHOP],
    routes: {
      [LIST(id)]: () => [200, { items: [{ ...product }], total: 1, page: 1, pageSize: 20 }],
      [UPDATE]: ({ body }) => {
        Object.assign(product, body);
        return [200, { product: { ...product } }];
      },
    },
  });
  const updates = () => api.calls.filter((c) => c.method === 'PATCH');
  return { product, updates };
}

describe('product archive and restore', () => {
  it('archives an active product after confirmation and refreshes the list', async () => {
    const user = userEvent.setup();
    const { updates } = catalog('active');
    renderRoute(`/app/${OWNED}/products`);
    await user.click(await screen.findByRole('button', { name: 'Archive Blue Shirt' }));
    expect(screen.queryByRole('button', { name: 'Restore Blue Shirt' })).not.toBeInTheDocument();
    const dialog = screen.getByRole('dialog', { name: 'Archive product' });
    expect(updates()).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Product archived')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Restore Blue Shirt' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(updates().map((c) => c.body)).toEqual([{ status: 'archived' }]);
  });

  it('restores an archived product to active, sending only the status', async () => {
    const user = userEvent.setup();
    const { updates } = catalog('archived');
    renderRoute(`/app/${OWNED}/products`);
    await user.click(await screen.findByRole('button', { name: 'Restore Blue Shirt' }));
    const dialog = screen.getByRole('dialog', { name: 'Restore product' });
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('Product restored')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Archive Blue Shirt' })).toBeInTheDocument();
    expect(updates().map((c) => c.body)).toEqual([{ status: 'active' }]);
  });

  it('changes nothing when the dialog is cancelled', async () => {
    const user = userEvent.setup();
    const { updates } = catalog('active');
    renderRoute(`/app/${OWNED}/products`);
    await user.click(await screen.findByRole('button', { name: 'Archive Blue Shirt' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(updates()).toHaveLength(0);
  });

  it('reports a failure and keeps the product as it was', async () => {
    const user = userEvent.setup();
    const api = mockApi({
      routes: {
        [LIST(OWNED)]: () => [
          200,
          {
            items: [
              {
                id: '7',
                name: 'Blue Shirt',
                sku: 'B',
                stockQty: 4,
                price: '10.00',
                status: 'archived',
              },
            ],
            total: 1,
            page: 1,
            pageSize: 20,
          },
        ],
        [UPDATE]: () => [500, 'INTERNAL_ERROR'],
      },
    });
    renderRoute(`/app/${OWNED}/products`);
    await user.click(await screen.findByRole('button', { name: 'Restore Blue Shirt' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(screen.getByRole('status')).not.toBeEmptyDOMElement());
    expect(screen.queryByText('Product restored')).not.toBeInTheDocument();
    // Still open, so the owner can try again.
    expect(screen.getByRole('dialog', { name: 'Restore product' })).toBeInTheDocument();
    expect(api.calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
  });

  it('offers neither action to an agent, who can only view products', async () => {
    catalog('archived', AGENT_SHOP.id);
    renderRoute(`/app/${AGENT_SHOP.id}/products`);
    expect(await screen.findByText('Blue Shirt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /restore|archive/i })).not.toBeInTheDocument();
  });
});
