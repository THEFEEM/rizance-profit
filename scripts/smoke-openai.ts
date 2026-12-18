/**
 * OpenAI REAL API smoke test — เรียก API จริง (มีค่าใช้จ่ายเล็กน้อย) · ไม่แตะ DB ใด ๆ
 *
 * Run (ต้องยืนยันด้วย --confirm):
 *   npm run smoke:openai -- --confirm
 *   (= npx tsx --tsconfig scripts/tsconfig.ai-tests.json scripts/smoke-openai.ts --confirm)
 *
 * · โหลดเฉพาะตัวแปร OPENAI_* จาก .env.local — ลบ DATABASE_URL ออกจาก process ก่อนเริ่ม
 * · ไม่พิมพ์ key · error แสดงเฉพาะ kind/status/code/requestId (ผ่าน lib/ai/openai-client)
 * · เรียกผ่านโค้ดจริงของแอป: parseUserMessage (routine) · scanSlip (routine, vision) · callOpenAI("analysis") (primary)
 * · ประมาณ 4 requests ต่อรอบ — ราคาตามหน้า pricing ของ model ที่ตั้งไว้
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

if (!process.argv.includes("--confirm")) {
  console.log("Real OpenAI API smoke test (costs tokens). Re-run with --confirm to proceed.");
  process.exit(2);
}

// ── ตัด env ที่ไม่เกี่ยว: ไม่มี DB ─────────────────────────────────────
for (const k of Object.keys(process.env)) {
  if (/^(DATABASE_URL|A3_DATABASE_URL|STRIPE_|OMISE_|SUPABASE_)/.test(k)) delete process.env[k];
}
for (const file of [".env.local", ".env"]) {
  try {
    for (const line of readFileSync(join(process.cwd(), file), "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*(OPENAI_[A-Z_]+)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      let val = m[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(m[1] in process.env)) process.env[m[1]] = val;
    }
  } catch {
    // optional file
  }
}

/** PNG สีขาว w×h (RGB) — สร้างในเครื่อง ไม่ต้องใช้ไฟล์ภายนอก */
function whitePng(w: number, h: number): string {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0xff)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}

let pass = 0;
let fail = 0;
function report(name: string, ok: boolean, ms: number, detail = ""): void {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name} (${ms} ms)${detail ? ` — ${detail}` : ""}`);
}

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const t = Date.now();
  const v = await fn();
  return [v, Date.now() - t];
}

async function main(): Promise<void> {
  const { describeAiConfig } = await import("../lib/ai/openai-config");
  const cfg = describeAiConfig();
  console.log("config:", JSON.stringify(cfg)); // ไม่มีค่า key
  if (!cfg.apiKeyConfigured || !cfg.primaryModel || !cfg.routineModel) {
    console.log("NOT CONFIGURED — set OPENAI_API_KEY and OPENAI_MODEL (+ optional OPENAI_MODEL_ROUTINE) in .env.local");
    process.exit(1);
  }
  // กันยิงคำขอที่รู้อยู่แล้วว่าล้ม — ตรวจเฉพาะ prefix (ไม่พิมพ์ค่า)
  if (!process.env.OPENAI_API_KEY?.trim().startsWith("sk-")) {
    console.log("OPENAI_API_KEY does not look like an OpenAI API key (expected prefix sk-) — replace the placeholder in .env.local");
    process.exit(1);
  }

  const { parseUserMessage } = await import("../lib/ai-chat");
  const { scanSlip } = await import("../lib/ai-slip");
  const { callOpenAI } = await import("../lib/ai/openai-client");
  const { today } = await import("../lib/date");

  const [rec, t1] = await timed(() => parseUserMessage("ซื้อกาแฟ 100 บาท จ่ายเงินสด", today()));
  report(
    `1 routine (${cfg.routineModel}) แชทบันทึกรายการ → record expense 100`,
    rec.type === "record" && rec.entry.kind === "expense" && rec.entry.amount === 100,
    t1,
    `type=${rec.type}`,
  );

  const [q, t2] = await timed(() => parseUserMessage("วิเคราะห์ข้อมูลรายเดือนกันยายน", "2026-11-19"));
  report(`2 routine (${cfg.routineModel}) กันยายน → 2026-09`,
    q.type === "query" && q.period === "2026-09" && q.metric !== "on_hand", t2,
    q.type === "query" ? `period=${q.period}, metric=${q.metric}` : `type=${q.type}`);

  const [s, t3] = await timed(() => scanSlip(whitePng(64, 64), "image/png", "expense", "transfer"));
  report(`3 routine (${cfg.routineModel}) vision input_image รับได้`, s.unavailable !== true, t3, `amount=${s.amount}`);

  const [p, t4] = await timed(() => callOpenAI("analysis", { input: "ตอบกลับด้วยคำว่า OK เท่านั้น" }));
  report(`4 primary (${cfg.primaryModel}) เข้าถึง model ได้`, p.ok, t4, p.ok ? `text=${(p.text ?? "").slice(0, 20)}` : `kind=${p.error.kind}`);
}

main()
  .catch((err) => {
    fail++;
    console.log(`FAIL unexpected exception — ${err instanceof Error ? err.name : "unknown"}`);
  })
  .finally(() => {
    console.log(`\nPASS ${pass} · FAIL ${fail}`);
    process.exit(fail === 0 ? 0 : 1);
  });
