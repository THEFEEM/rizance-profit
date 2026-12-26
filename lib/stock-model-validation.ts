import { z } from "zod";

/** T17 — ตรวจข้อมูลรุ่น/สี · รหัสเป็น A–Z 0–9 (ตัวพิมพ์เล็กแปลงให้) เพราะ "-" ใช้คั่นใน SKU */

/** ขนาดหน้า 11, 11.1 … 12 (11 ค่า) — ชุดเดียวกับ rizance-pos/lib/stock-models-api.ts */
export const FACE_SIZES: readonly number[] = Array.from({ length: 11 }, (_, i) => (110 + i) / 10);
export const isValidFaceSize = (n: number): boolean => FACE_SIZES.includes(n);

const code = (max: number) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() : v), z.string().max(max).regex(/^[A-Z0-9]+$/));
const text = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().min(1).max(max));
const money = z.number().finite().max(9_999_999.99)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, { message: "max 2 decimals" });

export const saveStockModelSchema = z.object({
  code: code(12),
  name: text(60),
  hasFaceSize: z.boolean(),
  isActive: z.boolean().default(true),
  sizes: z
    .array(z.object({
      code: code(8),
      /** null = รอราคา */
      price: money.refine((n) => n > 0).nullable(),
      cost: money.refine((n) => n >= 0).nullable(),
    }))
    .min(1)
    .max(20)
    .refine((s) => new Set(s.map((x) => x.code)).size === s.length, { message: "duplicate size" }),
  colorIds: z.array(z.string().uuid()).min(1).max(300),
});

export const saveStockColorSchema = z.object({ code: code(12), name: text(40) });

export type SaveStockModelInput = z.infer<typeof saveStockModelSchema>;
export type SaveStockColorInput = z.infer<typeof saveStockColorSchema>;
