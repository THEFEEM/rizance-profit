import { NextRequest, NextResponse } from "next/server";
import { getShopProfile } from "@/lib/shop-profile-queries";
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
  // E2 (T12) — หัวใบเสร็จจากข้อมูลร้าน (โลโก้ · ที่อยู่ · เบอร์ · เลขผู้เสียภาษี ถ้าร้านใส่ไว้)
  const shop = await getShopProfile(scope.userId);
  if (!shop) return unavailable();

  return NextResponse.json({
    data: {
      shopName: shop.shopName,
      shopLogoUrl: shop.logoUrl,
      shopAddress: shop.address,
      shopPhone: shop.phone,
      shopTaxId: shop.taxId,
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
