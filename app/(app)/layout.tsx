import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { BottomNav } from "@/components/BottomNav";
import { TodayHeader } from "@/components/TodayHeader";
import { today, formatDateLabel } from "@/lib/date";
import { CONTEXT_COOKIE, entryNavRoutes, resolveTodayContext } from "@/lib/context";
import { orgDisplayName } from "@/lib/project-ui";
import { getUserDisplayName } from "@/lib/user-display";
import { getPublicPosAppUrl, isProduction } from "@/lib/env";
import { getShopLogoUrl } from "@/lib/shop-profile-queries";

/** F3 (T5) — ลิงก์ POS · prod ไม่มี env → โดเมนจริง (ไม่ปล่อยลิงก์ localhost) */
function posHomeUrl(): string {
  const url = getPublicPosAppUrl();
  return isProduction() && url.includes("localhost") ? "https://pos.rizance.app" : url;
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const rawContext = (await cookies()).get(CONTEXT_COOKIE)?.value;
  const [resolved, shopLogoUrl] = await Promise.all([
    resolveTodayContext(user.id, undefined, rawContext),
    getShopLogoUrl(user.id),
  ]);
  const navRoutes = entryNavRoutes(resolved);

  return (
    // F4 (T5) — ทั้งแอปมีที่เลื่อนชั้นเดียวคือ <main> (หัว + แถบล่างอยู่กับที่)
    // เดิมหน้าจดรายการ/แชทเดาความสูงหัว/แถบล่างเป็นตัวเลข (57+61px) ไม่ตรงของจริง (โดยเฉพาะ iPhone safe-area)
    // → ทั้ง window และกรอบในเลื่อนได้ = กรอบเลื่อนซ้อน
    <div className="mx-auto flex h-dvh w-full max-w-md flex-col overflow-hidden bg-rz-bg">
      <TodayHeader
        displayName={
          resolved.mode === "project"
            ? orgDisplayName(resolved.project)
            : resolved.mode === "personal"
              ? getUserDisplayName(user)
              : user.shopName
        }
        // B7 (T14) — หัวจอที่เขียนชื่อร้านใช้โลโก้ร้าน · รูปคนใช้เฉพาะโหมดส่วนตัว
        avatarUrl={
          resolved.mode === "personal" ? user.avatarUrl : resolved.mode === "project" ? null : shopLogoUrl
        }
        dateLabel={formatDateLabel(today())}
        mode={resolved.mode}
        posUrl={resolved.mode === "regular" ? posHomeUrl() : undefined}
      />

      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</main>

      <BottomNav
        mode={resolved.mode}
        shopName={user.shopName}
        boothId={resolved.mode === "booth" ? resolved.boothId : undefined}
        boothName={resolved.mode === "booth" ? resolved.booth.name : undefined}
        projectId={resolved.mode === "project" ? resolved.projectId : undefined}
        projectName={resolved.mode === "project" ? resolved.project.name : undefined}
        orgName={resolved.mode === "project" ? resolved.project.orgName : undefined}
        todayHref={navRoutes.today}
        entryHref={navRoutes.entry}
        statsHref={navRoutes.stats}
        profileHref={navRoutes.profile}
      />
    </div>
  );
}
