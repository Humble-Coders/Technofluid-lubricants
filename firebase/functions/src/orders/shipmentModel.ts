/**
 * Dispatches as their own records (Sharnya, 30 Dec 2026): one dispatch is one truck to one
 * distributor and may carry packs from several of their orders. Its stock leaves when it is
 * dispatched (not with the invoice), and one invoice covers the whole dispatch.
 *
 *   shipments/{id}: {no, distributorId, distributorName, orders: [{orderId, dispatchNo}],
 *     lines: [{orderId, sku, productName, packLabel, productKey, packQtyMilli, baseUnit, packs, urgency}],
 *     note, by, at, stockOut: true, invoice: {saleId, invoiceNo} | null,
 *     received: {by, at, onBehalf} | null, deleted: false}
 *
 * Each order also keeps its part in order.dispatches (id = the shipment id), as before.
 * Only Cloud Functions write shipments.
 */
export const SHIPMENTS = "shipments";
/** The running dispatch number (Dispatch #1, #2, …). */
export const SHIPMENT_COUNTER = "counters/shipments";
/** At most this many orders in one dispatch. */
export const MAX_ORDERS_PER_SHIPMENT = 20;
