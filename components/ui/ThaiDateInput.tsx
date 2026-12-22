"use client";

import { forwardRef } from "react";
import { CalendarDays } from "lucide-react";
import { formatDateTh } from "@/lib/date";

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & {
  type?: "date" | "datetime-local";
};

/**
 * S3 (T14 · feedback-08) — ช่องวันที่ที่แสดง พ.ศ. เสมอ
 * <input type="date"> แสดงปีตามภาษาของเครื่อง (ส่วนใหญ่เป็น ค.ศ.) และสั่งเปลี่ยนไม่ได้
 * → แสดงข้อความ "22 ธ.ค. 2569" แล้ววางช่องจริงแบบโปร่งใสทับไว้ แตะแล้วเปิดปฏิทินของเครื่องเหมือนเดิม
 * ใช้แทน <input type="date"> ได้ตรง ๆ (props / value "YYYY-MM-DD" / onChange เหมือนกัน)
 */
export const ThaiDateInput = forwardRef<HTMLInputElement, Props>(function ThaiDateInput(
  { type = "date", className = "", value, disabled, onClick, ...props },
  ref,
) {
  const raw = typeof value === "string" ? value : "";
  const text = !raw
    ? "เลือกวันที่"
    : type === "date"
      ? formatDateTh(raw)
      : `${formatDateTh(raw.slice(0, 10))} ${raw.slice(11, 16)} น.`;

  return (
    <span
      className={`relative flex items-center justify-between gap-2 text-left focus-within:border-rz-green ${
        disabled ? "opacity-50" : ""
      } ${className}`}
    >
      <span className={`truncate ${raw ? "" : "text-rz-muted"}`}>{text}</span>
      <CalendarDays className="h-4 w-4 shrink-0 text-rz-muted" aria-hidden />
      <input
        ref={ref}
        type={type}
        value={value}
        disabled={disabled}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker();
          } catch (err) {
            // เบราว์เซอร์เก่าไม่มี showPicker — ช่องจริงยังรับแตะ/พิมพ์ได้ตามปกติ
            console.warn("[thai-date-input] showPicker unavailable", err);
          }
          onClick?.(e);
        }}
        className="absolute inset-0 h-full w-full cursor-pointer text-base opacity-0"
        {...props}
      />
    </span>
  );
});
