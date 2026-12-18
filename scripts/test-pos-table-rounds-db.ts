import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "postgresql://invalid/");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.port, "55450");
  assert.equal(url.pathname, "/rizance_pos_table_rounds_qa");
  assert.equal(process.env.POS_TABLE_ROUNDS, "1");
  process.env.JWT_SECRET = "local-table-rounds-regression-only";

  const { pool } = await import("../lib/db");
  const { openTableRound, listTableRounds, requestRoundBill, releaseSettledTableRound, summarizeTableVisits } = await import("../lib/pos-table-rounds");
  const { createPublicOrder, updatePosOrderStatus, createStaffOrder } = await import("../lib/pos-order-queries");
  const { closePosBill } = await import("../lib/pos-close-bill-queries");
  const shop = randomUUID(), otherShop = randomUUID(), tableId = randomUUID(), productId = randomUUID();
  try {
    for (const user of [shop, otherShop]) {
      await pool.query(
        `INSERT INTO users (id,email,password_hash,shop_name,subscription_plan,subscription_expires_at)
         VALUES ($1,$2,'fixture','Table test shop','business',now()+interval '1 day')`, [user, user + "@example.invalid"],
      );
    }
    await pool.query("INSERT INTO pos_tables (id,user_id,code,label) VALUES ($1,$2,'T07','Table 07')", [tableId, shop]);
    await pool.query("INSERT INTO pos_products (id,user_id,name,sell_price,stock_qty,track_stock) VALUES ($1,$2,'Test item',85,10,true)", [productId, shop]);
    const groupId = randomUUID(), modifierId = randomUUID();
    await pool.query("INSERT INTO pos_modifier_groups (id,user_id,name,min_select,max_select) VALUES ($1,$2,'Size',0,1)", [groupId, shop]);
    await pool.query("INSERT INTO pos_modifiers (id,group_id,name,price_delta) VALUES ($1,$2,'Regular',0)", [modifierId, groupId]);
    await pool.query("INSERT INTO pos_product_modifier_groups (product_id,group_id,sort_order) VALUES ($1,$2,0)", [productId, groupId]);
    assert.equal(await openTableRound(otherShop, tableId), null);
    assert.deepEqual(await listTableRounds(otherShop), []);
    const { GET } = await import("../app/api/pos/tables/rounds/route");
    const { NextRequest } = await import("next/server");
    assert.equal((await GET(new NextRequest("http://localhost/api/pos/tables/rounds"))).status, 401);
    const legacyQr = await createPublicOrder(shop, { orderType: "dine_in", tableCode: "T07", items: [{ productId, qty: 1 }] });
    assert.equal(legacyQr.totalAmount, "85.00");
    await assert.rejects(openTableRound(shop, tableId), /table_round_legacy_orders/);
    const legacyOrder = await pool.query("SELECT id FROM pos_orders WHERE user_id=$1 AND access_token=$2", [shop, legacyQr.accessToken]);
    await updatePosOrderStatus(shop, legacyOrder.rows[0].id, { status: "cancelled", cancelReason: "fixture" });
    const rounds = await Promise.all(Array.from({ length: 5 }, () => openTableRound(shop, tableId, { guestCount: 4, customerName: "Test party" })));
    assert.equal(new Set(rounds).size, 1);
    const roundId = rounds[0]!;
    assert.equal(await openTableRound(shop, tableId, { guestCount: 5 }), roundId);
    const opened = (await listTableRounds(shop))[0];
    assert.equal(opened.guestCount, 4);
    assert.equal(opened.customerName, "Test party");
    await pool.query("UPDATE pos_table_rounds SET opened_at = '2026-12-14 17:00:00+00' WHERE user_id=$1 AND id=$2", [shop, roundId]);
    assert.deepEqual(await summarizeTableVisits(shop, "2026-12-15"), { visits: 1, guests: 4, missingGuestCount: 0 });
    assert.deepEqual(await summarizeTableVisits(shop, "2026-12-14"), { visits: 0, guests: 0, missingGuestCount: 0 });
    assert.deepEqual(await summarizeTableVisits(otherShop, "2026-12-15"), { visits: 0, guests: 0, missingGuestCount: 0 });
    await assert.rejects(createPublicOrder(shop, { orderType: "dine_in", tableCode: "T07", items: [{ productId, qty: 1 }] }), /table_round_closed/);
    const base = { orderType: "dine_in" as const, tableCode: "T07", roundId, items: [{ productId, qty: 1 }] };
    const request = { ...base, requestId: randomUUID() };
    await assert.rejects(createPublicOrder(otherShop, request), /table_round_closed/);
    const guest = await Promise.all([createPublicOrder(shop, request), createPublicOrder(shop, request)]);
    assert.deepEqual(guest[0], guest[1]);
    const first = (await listTableRounds(shop))[0].orders[0];
    const input = { items: [], paymentMethod: "cash" as const, cashReceived: 200 };
    await assert.rejects(closePosBill(shop, input, {
      roundId, expectedTotal: "85.00", expectedOrderIds: [first.id],
    }), /table_round_pending/);
    await updatePosOrderStatus(shop, first.id, { status: "accepted" });
    await assert.rejects(closePosBill(shop, { items: base.items, paymentMethod: "cash", cashReceived: 100, linkOrderId: first.id }), /could not link/);
    await createPublicOrder(shop, {
      ...base, items: [{ productId, qty: 1, note: "Table kitchen note", modifierIds: [modifierId] }], requestId: randomUUID(),
    }, "staff");
    await createPublicOrder(shop, { ...base, requestId: randomUUID() }, "staff");
    const [, , toCancel] = (await listTableRounds(shop))[0].orders;
    await updatePosOrderStatus(shop, toCancel.id, { status: "cancelled", cancelReason: "fixture" });
    assert.equal(await requestRoundBill(guest[0].accessToken), true);
    const table = (await listTableRounds(shop))[0];
    assert.equal(table.billRequested, true);
    assert.equal(table.orders.length, 3);
    const kitchenOrder = table.orders.find(order => order.items[0].note === "Table kitchen note");
    assert.equal(kitchenOrder?.status, "accepted");
    assert.deepEqual(kitchenOrder.items[0].modifiers, [{ modifierName: "Regular" }]);
    const expectedOrderIds = table.orders.filter(o => o.status !== "cancelled").map(o => o.id);
    await assert.rejects(closePosBill(shop, input, { roundId, expectedTotal: "85.00", expectedOrderIds }), /table_round_changed/);
    await pool.query("UPDATE pos_products SET sell_price=95 WHERE id=$1", [productId]);
    await assert.rejects(releaseSettledTableRound(shop, roundId), /table_round_unpaid/);
    const payment = { roundId, expectedTotal: "170.00", expectedOrderIds, keepOpen: true };
    const settled = await Promise.allSettled([closePosBill(shop, input, payment), closePosBill(shop, input, payment)]);
    const paid = settled.find(result => result.status === "fulfilled");
    assert.ok(paid && paid.status === "fulfilled");
    assert.equal(settled.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(paid.value.bill.totalAmount, "170.00");
    assert.equal(paid.value.cash?.changeAmount, "30.00");
    assert.equal((await pool.query("SELECT id FROM pos_orders WHERE bill_id=$1", [paid.value.bill.id])).rowCount, 2);
    assert.equal((await pool.query("SELECT id FROM pos_bills WHERE user_id=$1", [shop])).rowCount, 1);
    const afterFirst = (await listTableRounds(shop))[0];
    assert.equal(afterFirst.roundId, roundId);
    assert.equal(afterFirst.billRequested, false);
    assert.equal(afterFirst.orders.filter(o => o.billStatus === "paid").length, 2);
    assert.equal(afterFirst.orders[0].items[0].productName, "Test item");
    assert.equal(afterFirst.orders[0].items[0].lineTotal, "85.00");
    assert.equal(await requestRoundBill(guest[0].accessToken), false);
    await createPublicOrder(shop, { ...base, requestId: randomUUID() }, "staff");
    const outstanding = (await listTableRounds(shop))[0].orders.filter(o => !o.billId && o.status !== "cancelled");
    assert.equal(outstanding.length, 1);
    await assert.rejects(releaseSettledTableRound(shop, roundId), /table_round_unpaid/);
    const second = { roundId, expectedTotal: "95.00", expectedOrderIds: [outstanding[0].id] };
    await assert.rejects(closePosBill(shop, input, second), /table_round_changed/);
    const paidAgain = await closePosBill(shop, { items: [], paymentMethod: "promptpay" }, { ...second, keepOpen: true });
    assert.equal(paidAgain.bill.totalAmount, "95.00");
    const afterSecond = (await listTableRounds(shop))[0];
    assert.equal(afterSecond.roundId, roundId);
    assert.equal(new Set(afterSecond.orders.filter(o => o.billStatus === "paid").map(o => o.billId)).size, 2);
    await releaseSettledTableRound(shop, roundId);
    assert.equal((await listTableRounds(shop))[0].roundId, null);
    assert.equal(await requestRoundBill(guest[0].accessToken), false);
    assert.notEqual(await openTableRound(shop, tableId), roundId);
    await assert.rejects(createPublicOrder(shop, { ...base, requestId: randomUUID() }), /table_round_closed/);
    const emptyRound = (await listTableRounds(shop))[0].roundId!;
    await releaseSettledTableRound(shop, emptyRound);
    assert.equal((await listTableRounds(shop))[0].roundId, null);
    const legacy = await createStaffOrder(shop, { items: base.items, paymentTiming: "after" });
    assert.equal(legacy.status, "accepted");
    console.log("PASS: guest count, Bangkok daily report, kitchen modifiers, shop isolation, one open round, duplicate retry, pending guard, legacy checkout guard, cancellation, bill request, stale total, locked prices, concurrent checkout, multiple payments, explicit release, stale QR and existing staff order");
  } finally {
    await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [[shop, otherShop]]);
    await pool.end();
  }
}
void main().catch(err => { console.error(err); process.exitCode = 1; });


