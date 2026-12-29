# NexOps visual direction

Use the frontend-design skill in Claude Code when available. Both agents should follow this brief directly even without plugins. Before coding, identify the customer's task, first visible product, dominant image, type pairing and primary action. Inspect existing tokens and any supplied brand references. Keep one implementation with tenant-scoped theme values. The examples below are demo directions, never production defaults hard-coded by business name.

## Elora · fragrance
Use warm ivory #FAF7F0, deep ink #24201E and dark plum #603547. Pair a restrained editorial serif headline with readable sans UI. Feature a single bottle in warm directional light, with generous negative space and the label in focus. Desktop uses an asymmetric image and text split. Mobile uses an intentional crop, then a concise title and “Shop fragrances”. Show name, volume and price together. Show scent notes only when present in the catalog. Keep the bottle visible when chat opens on desktop.

## Noksha · apparel
Use chalk #FAFAF7, charcoal #202522 and forest #214D40. Use a sharper sans heading, garment photography in portrait crops, compact category links and a dense collection grid. Give fabric, fit and available options prominence only when supplied. A customer should recognize the store from the first screen even with its logo hidden.

## Shared layout
- Existing admin shell stays consistent across businesses. Start Orders with search, status and useful rows. Right-align amounts and use tabular numerals. On mobile expose the order number, status, total and one clear details action. Keep AI insights beside relevant data with source links.
- Prefer existing tokens. Starting values if absent are 4/8/12/16/24/32/48/64 px spacing, 16px body, 44px touch targets, restrained radii and one accent. Use a Bengali-capable fallback and test vowel marks, wrapping and ৳ prices. Validate actual foreground/background contrast after tenant overrides.
- Keep product images consistent within a collection. Use responsive sources, reserved dimensions, meaningful alt text and owned or licensed assets. If assets are missing, use a neutral fallback and report what the owner must supply.
- Keep product price, availability and purchase action easy to scan. At checkout show the delivery charge before submission, retain inputs after errors and keep the total visible. Chat starts closed. Its button must never cover cart, checkout or focus. Restore keyboard focus on close.
- Avoid ornamental gradients, glass panels, pill-heavy layouts, repetitive cards, giant slogans, generic AI copy, gratuitous shadows, artificial urgency and invented reviews. Motion should clarify a state change and honor reduced motion.
- Check keyboard navigation, focus, zoom, long copy, contrast, slow loading and errors. Inspect actual rendered screens at the widths in CONTRACT.md. Save sanitized evidence for mobile and desktop. Record defects, correct and recheck. A passing build alone cannot establish visual quality.
