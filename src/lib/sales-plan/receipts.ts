import "server-only";

/** Платежи из журнала продаж либо ранее учтённая оплата из заявки. */
export const receiptEntries = `(
  SELECT p.request_id, p.paid_on, p.currency, p.amount FROM sales_payments p
  UNION ALL
  SELECT r.id, r.paid_at, r.currency, r.paid_amount FROM requests r
  WHERE r.payment_status <> 'none' AND r.paid_amount IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM sales_payments p WHERE p.request_id = r.id)
) AS receipts`;
