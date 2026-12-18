import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { DeleteAccountFlow } from "@/components/profile/DeleteAccountFlow";

/** A-3.4 — ลบบัญชี (ในแอป) · ต้องล็อกอิน (layout ของ (app) บังคับอยู่แล้ว · ตรวจซ้ำเพื่อความชัด) */
export const dynamic = "force-dynamic";

export default async function DeleteAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  if (process.env.ACCOUNT_DELETION_ENABLED !== "true") redirect("/delete-account");
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/profile/delete");
  const params = await searchParams;
  const reauth = params.reauth === "ok" ? "ok" : params.reauth === "failed" ? "failed" : null;

  return <DeleteAccountFlow email={user.email} reauthReturn={reauth} />;
}
