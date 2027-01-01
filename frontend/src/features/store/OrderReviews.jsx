import { useResource } from '../../shared/lib/useResource.js';
import { Done, Failure, TextField } from './PublicFields.jsx';
import { useStore } from './StoreContext.js';
import { usePublicForm } from './usePublicForm.js';

function ReviewForm({ item, send }) {
  const form = usePublicForm({ rating: '', name: '', body: '' }, (values) =>
    send({
      itemId: item.itemId,
      rating: Number(values.rating),
      name: values.name,
      body: values.body,
    }),
  );
  if (form.result) return <Done>Thanks. Your review appears once the store has published it.</Done>;
  return (
    <form onSubmit={form.submit} className="grid gap-4 pt-4" noValidate>
      <fieldset>
        <legend className="mb-1 text-sm font-bold">Your rating</legend>
        <div className="flex flex-wrap gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="n-opt cursor-pointer gap-2 text-sm">
              <input
                type="radio"
                name={`rating-${item.itemId}`}
                value={n}
                checked={form.values.rating === String(n)}
                onChange={form.set('rating')}
              />
              {n} {n === 1 ? 'star' : 'stars'}
            </label>
          ))}
        </div>
        {form.errors.rating && <p className="mt-1 text-sm text-(--s-danger)">Choose a rating.</p>}
      </fieldset>
      <TextField
        label="Name shown with your review"
        maxLength={60}
        value={form.values.name}
        onChange={form.set('name')}
        error={form.errors.name}
        required
      />
      <TextField
        label="Your review"
        multiline
        maxLength={2000}
        value={form.values.body}
        onChange={form.set('body')}
        error={form.errors.body}
        required
      />
      <Failure>{form.failure}</Failure>
      <button type="submit" className="s-btn justify-self-start" disabled={form.busy}>
        {form.busy ? 'Sending…' : 'Submit review'}
      </button>
    </form>
  );
}

/**
 * Shown with a delivered order, on its tracking page or in the customer's account. `load` and
 * `send` carry the proof of purchase: the tracking link's token, or the signed-in session.
 */
export function OrderReviews({ id, load, send, className = 'n-panel' }) {
  const { slug } = useStore();
  const { status, data } = useResource(`review-items:${slug}:${id}`, load);
  if (status !== 'ready' || !data.items?.length) return null;
  return (
    <section aria-labelledby="review-heading" className={className}>
      <h2 id="review-heading" className="s-head n-h3">
        Review your items
      </h2>
      <ul className="mt-2 divide-y divide-(--s-line)">
        {data.items.map((item) => (
          <li key={item.itemId} className="py-3 text-sm">
            {item.reviewed ? (
              <p className="break-words">
                {item.name} <span className="s-muted">(reviewed)</span>
              </p>
            ) : (
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center break-words font-medium">
                  Review {item.name}
                </summary>
                <ReviewForm item={item} send={send} />
              </details>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
