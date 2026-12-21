import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { CONTEXT_COOKIE, resolveTodayContext } from "@/lib/context";
import { listBoothMembers } from "@/lib/booth-queries";
import { SHOW_PARTNERS_SECTION } from "@/lib/feature-flags";
import { listShopMembers } from "@/lib/shop-member-queries";
import { getShopProfile } from "@/lib/shop-profile-queries";
import { ProfilePageContent } from "@/components/profile/ProfilePageContent";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const rawContext = (await cookies()).get(CONTEXT_COOKIE)?.value;
  const ctx = await resolveTodayContext(user.id, undefined, rawContext);

  const shopMembers =
    SHOW_PARTNERS_SECTION && ctx.mode === "regular"
      ? await listShopMembers(user.id)
      : [];

  // E2 (T12) — ข้อมูลร้าน (โหมดร้านเท่านั้น)
  const shopProfile = ctx.mode === "regular" ? await getShopProfile(user.id) : null;

  const boothMembers =
    SHOW_PARTNERS_SECTION && ctx.mode === "booth"
      ? await listBoothMembers(user.id, ctx.boothId)
      : [];

  const boothClosed =
    SHOW_PARTNERS_SECTION && ctx.mode === "booth"
      ? ctx.booth.status === "closed"
      : false;

  return (
    <>
      {process.env.PROFIT_STAFF_ENABLED === "1" && ctx.mode === "regular" && (
        <Link href="/profile/team" className="mx-4 mt-4 block rounded-xl bg-rz-elevated p-3">ทีมและสาขา</Link>
      )}
      <ProfilePageContent
        user={user}
        mode={ctx.mode}
        boothId={ctx.mode === "booth" ? ctx.boothId : undefined}
        boothName={ctx.mode === "booth" ? ctx.booth.name : undefined}
        projectId={ctx.mode === "project" ? ctx.projectId : undefined}
        shopMembers={shopMembers}
        boothMembers={boothMembers}
        boothClosed={boothClosed}
        shopProfile={shopProfile}
      />
    </>
  );
}
