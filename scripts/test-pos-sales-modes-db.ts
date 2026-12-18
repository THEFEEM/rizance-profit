import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function run() {
  const url = new URL(process.env.POS_SALES_TEST_DATABASE_URL ?? "postgres://invalid/");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/rizance_pos_sales_test");
  assert.equal(url.search, "");
  process.env.DATABASE_URL = url.href;
  process.env.JWT_SECRET = "local-pos-receipt-regression-only";

  const { NextRequest } = await import("next/server");
  const { signSession, SESSION_COOKIE, verifySession } = await import("../lib/jwt");
  const { createReceiptToken } = await import("../lib/pos-receipt-token");
  const { POST: issueReceipt } = await import("../app/api/pos/bills/[id]/receipt-link/route");
  const { POST: readReceipt } = await import("../app/api/public/pos-receipt/route");
  const { pool } = await import("../lib/db");
  const { closePosBill } = await import("../lib/pos-close-bill-queries");
  const { voidPosBill } = await import("../lib/pos-bill-queries");
  const {
    createStaffOrder, createKitchenTicketFromBill, updatePosOrderStatus,
    PosBillNotFoundForTicketError, PosOrderHasBillError,
  } = await import("../lib/pos-order-queries");
  const userIds: string[] = [];
  async function createShop() {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, shop_name, subscription_plan, subscription_expires_at)
       VALUES ($1, $2, 'fixture', 'POS test shop', 'business', now() + interval '1 day')`,
      [id, `${id}@example.invalid`],
    );
    userIds.push(id);
    return id;
  }

  try {
    const shop = await createShop();
    const otherShop = await createShop();
    const productId = randomUUID();
    await pool.query(
      `INSERT INTO pos_products (id, user_id, name, sell_price, stock_qty)
       VALUES ($1, $2, 'Test item', 75.25, 10)`,
      [productId, shop],
    );
    const items = [{ productId, qty: 1, note: "Test kitchen note" }];
    const payment = { items, payments: [{ method: "cash" as const, amount: 75.25 }], cashReceived: 80 };

    const queued = await createStaffOrder(shop, { items, paymentTiming: "after" });
    assert.equal(queued.paymentTiming, "after");
    assert.equal(queued.billId, null);
    const cancelled = await updatePosOrderStatus(shop, queued.id, {
      status: "cancelled", cancelReason: "Customer changed order",
    });
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled.cancelReason, "Customer changed order");
    assert.equal((await pool.query("SELECT id FROM pos_bills WHERE user_id = $1", [shop])).rowCount, 0);
    console.log("PASS queue-first cancellation records a reason without creating a bill");

    const paid = await closePosBill(shop, { ...payment, queueAfterPayment: true });
    assert.equal(paid.bill.totalAmount, "75.25");
    assert.equal(paid.cash?.changeAmount, "4.75");
    const tickets = await Promise.all(Array.from({ length: 10 }, () =>
      createKitchenTicketFromBill(shop, paid.bill.id)));
    assert.equal(new Set(tickets.map((ticket) => ticket.id)).size, 1);
    const ticket = tickets[0];
    assert.equal(ticket.billId, paid.bill.id);
    assert.equal(ticket.orderNo, paid.orderNo);
    assert.equal(ticket.paymentTiming, "before");
    assert.equal(ticket.items[0]?.note, "Test kitchen note");
    await assert.rejects(createKitchenTicketFromBill(otherShop, paid.bill.id), PosBillNotFoundForTicketError);
    console.log("PASS pay-first links one kitchen ticket to the bill and preserves item notes");

    async function issue(userId?: string) {
      const headers = userId ? { Cookie: `${SESSION_COOKIE}=${await signSession(userId)}` } : undefined;
      return issueReceipt(new NextRequest("http://localhost/api/pos/receipt-link", { method: "POST", headers }),
        { params: Promise.resolve({ id: paid.bill.id }) });
    }
    function redeem(token: unknown) {
      return readReceipt(new NextRequest("http://localhost/api/public/pos-receipt", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
      }));
    }
    assert.equal((await issue()).status, 401);
    assert.equal((await issue(otherShop)).status, 404);
    const issued = await issue(shop);
    assert.equal(issued.status, 200);
    const { data: { token } } = await issued.json();
    assert.equal(await verifySession(token), null);
    const publicResponse = await redeem(token);
    assert.equal(publicResponse.status, 200);
    assert.equal(publicResponse.headers.get("cache-control"), "no-store");
    const { data: receipt } = await publicResponse.json();
    assert.equal(receipt.billNo, paid.bill.billNo);
    assert.equal(receipt.totalAmount, "75.25");
    assert.deepEqual(Object.keys(receipt.items[0]).sort(), ["lineTotal", "productName", "quantity"]);
    assert.deepEqual(Object.keys(receipt.payments[0]).sort(), ["amount", "method"]);
    assert.equal("incomeEntryId" in receipt, false);
    const parts = token.split(".");
    parts[3] = (parts[3][0] === "A" ? "B" : "A") + parts[3].slice(1);
    assert.equal((await redeem(parts.join("."))).status, 404);
    const clock = Date.now;
    let expiredToken: string;
    try {
      Date.now = () => clock() - 8 * 24 * 60 * 60 * 1000;
      expiredToken = (await createReceiptToken({ userId: shop, billId: paid.bill.id })).token;
    } finally {
      Date.now = clock;
    }
    assert.equal((await redeem(expiredToken)).status, 404);
    console.log("PASS receipt requires shop ownership to issue and exposes only allowed fields to guests");

    await assert.rejects(updatePosOrderStatus(shop, ticket.id, {
      status: "cancelled", cancelReason: "Paid order",
    }), PosOrderHasBillError);
    await voidPosBill(shop, paid.bill.id, "Customer cancelled after payment");
    const { rows: state } = await pool.query(
      `SELECT o.status AS order_status, o.cancel_reason, b.status AS bill_status, p.stock_qty::text
       FROM pos_orders o JOIN pos_bills b ON b.id = o.bill_id
       JOIN pos_products p ON p.user_id = o.user_id WHERE o.id = $1 AND p.id = $2`,
      [ticket.id, productId],
    );
    assert.equal(state[0]?.order_status, "cancelled");
    assert.equal(state[0]?.cancel_reason, "Customer cancelled after payment");
    assert.equal(state[0]?.bill_status, "voided");
    assert.equal(Number(state[0]?.stock_qty), 10);
    assert.ok(paid.bill.incomeEntryId);
    const { rows: income } = await pool.query(
      "SELECT voided_at, void_reason FROM income_entries WHERE id = $1 AND user_id = $2",
      [paid.bill.incomeEntryId, shop],
    );
    assert.ok(income[0]?.voided_at);
    assert.equal(income[0]?.void_reason, "Customer cancelled after payment");
    const { data: voidReceipt } = await (await redeem(token)).json();
    assert.equal(voidReceipt.status, "voided");
    assert.equal("voidReason" in voidReceipt, false);
    assert.equal((await issue(shop)).status, 404);
    console.log("PASS paid cancellation voids bill, reverses recorded income and restores stock");

    const anotherQueue = await createStaffOrder(shop, { items, paymentTiming: "after" });
    const settled = await closePosBill(shop, { ...payment, linkOrderId: anotherQueue.id });
    assert.equal(settled.orderNo, undefined);
    const { rows: linked } = await pool.query("SELECT id FROM pos_orders WHERE bill_id = $1", [settled.bill.id]);
    assert.deepEqual(linked.map((row) => row.id), [anotherQueue.id]);
    console.log("PASS collecting a queued order links its existing order instead of making another");
  } finally {
    try {
      await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [userIds]);
    } finally {
      await pool.end();
    }
  }
}
