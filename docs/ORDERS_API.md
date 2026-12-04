# Orders API

A store's own system (website, shop backend, ERP) sends its orders here, so the
assistant can answer customers about them. There is no need to enter them by hand.

## 1. Create an API key

Sign in as an administrator and open **Integrations**, then **Create key**. Copy
the key (`sdk_…`) straight away: it is shown once, and only its hash is stored.
Give each system its own key. A key can be revoked at any time.

## 2. Send orders

```
POST /api/integrations/orders
Authorization: Bearer sdk_...
Content-Type: application/json
```

```json
{
  "orders": [
    {
      "orderNumber": "ORD-10234",
      "customerEmail": "customer@example.com",
      "status": "SHIPPED",
      "items": [{ "name": "Desk Lamp", "quantity": 1, "unitPriceCents": 4500 }],
      "totalCents": 4500,
      "currency": "PKR",
      "trackingNumber": "TRK-123",
      "placedAt": "2026-12-01T10:00:00Z",
      "shippedAt": "2026-12-02T09:00:00Z",
      "refunds": [
        { "status": "REQUESTED", "amountCents": 4500, "reason": "Arrived broken", "requestedAt": "2026-12-03T08:00:00Z" }
      ]
    }
  ]
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `orderNumber` | yes | 3–40 letters, digits, `-` or `_`. Sending the same number again **updates** the order. |
| `customerEmail` | yes | Used to link the order to the customer's account. |
| `status` | yes | `PENDING`, `PAID`, `SHIPPED`, `DELIVERED` or `CANCELLED`. |
| `totalCents` | yes | Amounts are whole cents (or paisa): 4500 = 45.00. |
| `placedAt` | yes | ISO 8601 date and time. |
| `items` | no | Up to 50 lines. |
| `currency` | no | 3-letter code, default `USD`. |
| `trackingNumber`, `shippedAt`, `deliveredAt`, `cancelledAt` | no | |
| `refunds` | no | When sent, **replaces** the order's refunds (`[]` removes them). Omit to leave them unchanged. Status: `REQUESTED`, `APPROVED`, `REJECTED` or `PAID`. |

Up to 100 orders per request, and 120 requests per minute per key.

Response:

```json
{
  "success": true,
  "results": [
    { "orderNumber": "ORD-10234", "status": "created", "linked": false,
      "claimUrl": "https://your-site/claim-order?token=..." }
  ]
}
```

Errors: `401` missing, wrong or revoked key; `400` invalid data (the response
lists each problem); `429` too many requests.

## 3. How orders reach the right customer

Anyone can register here with any email address, so an order is **not** attached
to an account just because the emails match. That would let a stranger read
someone else's orders.

- **Customers who signed in with Google** have a confirmed email. Their orders
  are attached automatically, including orders sent before they first signed in.
- **Everyone else** uses the `claimUrl` returned for each new order. Put it in the
  order confirmation email ("Track this order with our assistant"). The customer
  opens it, signs in or registers, and the order is added to their account. Each
  link works once.

The first time someone signs in with Google to an account that was created with
a password, the old password and sessions are ended, because whoever set them
may not own the email.

## Without a developer: upload a CSV file

**Integrations → Upload orders from a CSV file.** Click **Download template**, fill
it in (Excel, Google Sheets: *File → Download → CSV*), and upload it. A ready
example is `docs/sample-orders.csv`.

- One row per **item**. Rows with the same `order_number` make one order; the
  order details (email, status, dates, total) are read from its first row.
- Required columns: `order_number`, `customer_email`, `status`, `placed_at`, `total`.
  Optional: `currency`, `tracking_number`, `shipped_at`, `delivered_at`,
  `cancelled_at`, `item_name`, `quantity`, `unit_price`, `refund_status`,
  `refund_amount`, `refund_reason`, `refund_requested_at`.
- Amounts are normal money values (`4500.00`), not cents. Dates as `YYYY-MM-DD`.
- Column names may use spaces and any case (`Order Number`). Semicolon-separated
  files from Excel work too.
- Up to 2 MB and 500 orders per file. Uploading an order number again updates it.
- The whole file is checked first. If any row is wrong, **nothing** is imported
  and the page lists the problem rows.
- After an upload, **Download results with claim links** gives a CSV with each
  new order's claim link, to send to the customer.

## Configuration

`APP_BASE_URL` (optional) is the website address used in claim links, e.g.
`https://your-app.vercel.app`. When unset, the first `CORS_ORIGINS` entry is used.
