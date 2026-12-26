import { NextRequest, NextResponse } from "next/server";
import {
  getPosSessionUser,
  isUserPosAllowed,
  posUnauthorizedResponse,
  requirePosSession,
} from "@/lib/pos-auth";
import { getPosShopTypeInfo } from "@/lib/pos-settings-queries";

export async function GET(req: NextRequest) {
  const userId = await requirePosSession(req);
  if (userId instanceof NextResponse) return userId;

  const user = await getPosSessionUser(userId);
  if (!user) return posUnauthorizedResponse();

  const [posAllowed, shop] = await Promise.all([isUserPosAllowed(userId), getPosShopTypeInfo(userId)]);

  return NextResponse.json({
    data: {
      user,
      posAllowed,
      shopType: shop.shopType,
      hasOpenTables: shop.hasOpenTables,
      centralStock: shop.centralStock,
    },
  });
}
