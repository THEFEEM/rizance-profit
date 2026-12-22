"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { axisTickLabel, chartAxis, minBarSize } from "@/lib/chart-axis";
import { formatDateLabel, formatDayShort, formatWeekdayShortThai } from "@/lib/date";
import { formatMoneyShort } from "@/lib/money";

const COLOR_POSITIVE = { green: "#4ADE9E", amber: "#EF9F27", purple: "#B69CE8" } as const;
const TEXT_POSITIVE = { green: "text-rz-green", amber: "text-rz-amber", purple: "text-rz-purple" } as const;
const COLOR_NEGATIVE = "#F87171";
const COLOR_GRID = "#243049";
const COLOR_AXIS = "#9AA6B8";

/** ตัวเลข (number) ใช้วาดแท่งเท่านั้น · ตัวเงินที่แสดงใช้ string จาก server */
export type DailyProfitChartPoint = {
  date: string;
  profit: number;
  profitDisplay: string;
  incomeDisplay: string;
  expenseDisplay: string;
};

export type DailyExpenseChartPoint = {
  date: string;
  expense: number;
  expenseDisplay: string;
};

type ChartPoint = DailyProfitChartPoint | DailyExpenseChartPoint;

/** ช่วงสั้นเห็นชื่อวันได้ครบทุกแท่ง */
const WEEKDAY_MAX_DAYS = 10;

/**
 * S6 (T14) — ป้ายแกน 2 บรรทัด
 * ช่วงสั้น: "ศ / 18" · ช่วงยาว: "18 / ธ.ค." (เดือนขึ้นเฉพาะป้ายแรกกับตอนเปลี่ยนเดือน)
 */
export function dayTickLines(date: string, days: number, prevTickDate: string | null): [string, string] {
  const day = String(Number(date.slice(8, 10)));
  if (days <= WEEKDAY_MAX_DAYS) return [formatWeekdayShortThai(date), day];
  const newMonth = prevTickDate === null || prevTickDate.slice(0, 7) !== date.slice(0, 7);
  return [day, newMonth ? formatDayShort(date).split(" ")[1] : ""];
}

export function DailyProfitChart({
  data,
  currency = "THB",
  accent = "green",
  mode = "profit",
}: {
  data: ChartPoint[];
  currency?: string;
  accent?: "green" | "amber" | "purple";
  mode?: "profit" | "expense";
}) {
  if (data.length === 0) {
    return (
      <div className="flex h-[200px] items-center justify-center text-sm text-rz-hint">
        ยังไม่มีข้อมูลในช่วงนี้
      </div>
    );
  }

  const isExpense = mode === "expense";
  const valueOf = (p: ChartPoint) => ("profit" in p ? p.profit : p.expense);
  const axis = chartAxis(data.map(valueOf));
  const every = data.length <= WEEKDAY_MAX_DAYS ? 1 : Math.ceil(data.length / 8);

  return (
    <div className="h-[216px] w-full select-none [&_.recharts-surface]:outline-none">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={COLOR_GRID} strokeDasharray="3 3" vertical={false} horizontalValues={axis.ticks} />
          <XAxis
            dataKey="date"
            height={36}
            interval={every - 1}
            axisLine={false}
            tickLine={false}
            tick={({ x, y, payload }) => {
              // index ของ recharts นับเฉพาะป้ายที่แสดง → หาตำแหน่งจริงจากวันที่
              const i = data.findIndex((p) => p.date === payload.value);
              if (i < 0) return <g />;
              const [top, bottom] = dayTickLines(data[i].date, data.length, data[i - every]?.date ?? null);
              return (
                <text x={x} y={y} textAnchor="middle" fill={COLOR_AXIS} fontSize={11}>
                  <tspan x={x} dy={12}>{top}</tspan>
                  {bottom ? <tspan x={x} dy={13} fontSize={10}>{bottom}</tspan> : null}
                </text>
              );
            }}
          />
          <YAxis
            domain={axis.domain}
            ticks={axis.ticks}
            allowDataOverflow
            tick={{ fill: COLOR_AXIS, fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            width={40}
            tickFormatter={axisTickLabel}
          />
          <ReferenceLine y={0} stroke={COLOR_GRID} />
          {/* S7 (T14) — แตะคอลัมน์ของวันไหนก็ได้ กล่องค้างไว้จนแตะที่อื่น (มือถือไม่มี hover) */}
          <Tooltip
            trigger="click"
            cursor={{ fill: "rgba(255,255,255,0.06)" }}
            wrapperStyle={{ zIndex: 10 }}
            content={({ active, payload }) => {
              const row = active ? (payload?.[0]?.payload as ChartPoint | undefined) : undefined;
              if (!row) return null;
              return (
                <div className="rounded-lg border-[0.5px] border-rz-border bg-rz-elevated px-3 py-2 text-xs shadow-lg">
                  <p className="text-rz-text">{formatDateLabel(row.date)}</p>
                  {"profit" in row ? (
                    <>
                      <p className="rz-tabular mt-1 whitespace-nowrap font-medium text-rz-muted">
                        <span className="text-rz-green">+{formatMoneyShort(row.incomeDisplay, currency)}</span>{" "}
                        <span className="text-rz-red">−{formatMoneyShort(row.expenseDisplay, currency)}</span>
                        {" = "}
                        <span className={row.profit < 0 ? "text-rz-red" : TEXT_POSITIVE[accent]}>
                          {formatMoneyShort(row.profitDisplay, currency)}
                        </span>
                      </p>
                      <p className="mt-0.5 text-[10px] text-rz-hint">รายรับ − รายจ่าย = กำไร</p>
                    </>
                  ) : (
                    <p className="rz-tabular mt-1 font-medium text-rz-red">
                      รายจ่าย {formatMoneyShort(row.expenseDisplay, currency)}
                    </p>
                  )}
                </div>
              );
            }}
          />
          <Bar
            dataKey={isExpense ? "expense" : "profit"}
            radius={[4, 4, 0, 0]}
            minPointSize={minBarSize}
            maxBarSize={48}
            isAnimationActive={false}
          >
            {data.map((p) => (
              <Cell
                key={p.date}
                fill={isExpense || valueOf(p) < 0 ? COLOR_NEGATIVE : COLOR_POSITIVE[accent]}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <span className="sr-only">{isExpense ? "กราฟรายจ่ายรายวัน" : "กราฟกำไรรายวัน"} แตะแท่งเพื่อดูตัวเลข</span>
    </div>
  );
}
