import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getPosBillDetail } from "@/lib/pos-bill-queries";
import { readReceiptToken } from "@/lib/pos-receipt-token";

const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

function unavailable() {
  return NextResponse.json({ error: "receipt_unavailable" }, { status: 404, headers });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const scope = await readReceiptToken(body?.token);
  if (!scope) return unavailable();

  const bill = await getPosBillDetail(scope.userId, scope.billId);
  if (!bill) return unavailable();
  const { rows } = await query<{ shop_name: string }>("SELECT shop_name FROM users WHERE id = $1", [scope.userId]);
  if (!rows[0]) return unavailable();

  return NextResponse.json({
    data: {
      shopName: rows[0].shop_name,
      billNo: bill.billNo,
      createdAt: bill.createdAt,
      status: bill.status,
      totalAmount: bill.totalAmount,
      paymentMethod: bill.paymentMethod,
      payments: bill.payments?.map(({ method, amount }) => ({ method, amount })),
      items: bill.items.map(({ productName, quantity, lineTotal, modifiers }) => ({
        productName, quantity, lineTotal,
        modifiers: modifiers?.map(({ modifierName }) => modifierName),
      })),
    },
  }, { headers });
}
