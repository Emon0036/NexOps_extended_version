/** Tells open dashboards that an order changed. It carries ids only; each screen reads again. */
export function announceOrder(realtime, { businessId, orderId, suppliers = [] }) {
  const send = (id, extra) =>
    realtime?.io?.to(`inbox:${id}`).emit('orders:updated', { businessId: id, ...extra });
  send(businessId, { orderId });
  for (const id of suppliers) send(id, {});
}
