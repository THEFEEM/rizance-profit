import Link from "next/link";
import { TriangleAlert } from "lucide-react";

/** S2 (T14) — ยังไม่จดค่าเช่า/ค่าแรง อัตรากำไรจะดูดีเกินจริง → เตือน + พาไปจดโดยเลือกหมวดไว้ให้ */
export function FixedCostNotice() {
  return (
    <div className="mx-4 mt-3 rounded-[14px] border-[0.5px] border-rz-amber/40 bg-rz-amber/10 px-4 py-3" role="note">
      <p className="flex items-start gap-2 text-sm text-rz-amber">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
        ยังไม่มีค่าเช่า/ค่าแรงในช่วงนี้ กำไรอาจสูงกว่าจริง
      </p>
      <Link
        href="/entry?tab=expense&category=rent"
        className="tap-target mt-2 inline-flex min-h-12 items-center rounded-full border-[0.5px] border-rz-amber/50 px-4 text-sm font-medium text-rz-amber active:bg-rz-elevated"
      >
        จดค่าใช้จ่ายคงที่
      </Link>
    </div>
  );
}
