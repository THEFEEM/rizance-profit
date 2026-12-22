"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { axisTickLabel, chartAxis, minBarSize } from "@/lib/chart-axis";
import { formatMonthLabel } from "@/lib/date";
import { formatMoney } from "@/lib/money";

const COLOR_INCOME = "#4ADE9E";
const COLOR_EXPENSE = "#F87171";
const COLOR_GRID = "#243049";
const COLOR_AXIS = "#9AA6B8";

export type MonthlyChartPoint = {
  month: string;
  /** ป้ายแกนแบบสั้น "ม.ค" — ต้องลงครบ 12 เดือนที่จอ 360px (S4) */
  label: string;
  income: number;
  expense: number;
  incomeDisplay: string;
  expenseDisplay: string;
};

const SERIES = [
  { key: "income", label: "รายรับ", color: COLOR_INCOME },
  { key: "expense", label: "รายจ่าย", color: COLOR_EXPENSE },
] as const;

export function MonthlyIncomeExpenseChart({
  data,
  currency = "THB",
  highlightMonth,
  onMonthClick,
}: {
  data: MonthlyChartPoint[];
  currency?: string;
  highlightMonth?: string;
  onMonthClick: (month: string) => void;
}) {
  if (data.length === 0) {
    return (
      <div className="flex h-[200px] items-center justify-center text-sm text-rz-hint">
        ยังไม่มีข้อมูลในปีนี้
      </div>
    );
  }

  const axis = chartAxis(data.flatMap((d) => [d.income, d.expense]));

  return (
    <div className="w-full select-none [&_.recharts-surface]:outline-none">
      {/* S8 (T14) — จุดสีตรงกับแท่ง · รายรับมาก่อน */}
      <ul className="mb-1 flex justify-end gap-3 text-[11px] text-rz-muted">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: s.color }} aria-hidden />
            {s.label}
          </li>
        ))}
      </ul>
      <div className="h-[200px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 8, right: 0, left: 0, bottom: 0 }}
            barCategoryGap="18%"
            barGap={1}
            className="cursor-pointer"
            onClick={(state) => {
              const month = data[Number(state?.activeTooltipIndex)]?.month;
              if (month) onMonthClick(month);
            }}
          >
            <CartesianGrid stroke={COLOR_GRID} strokeDasharray="3 3" vertical={false} horizontalValues={axis.ticks} />
            <XAxis
              dataKey="month"
              interval={0}
              tick={({ x, y, payload }) => {
                const point = data.find((d) => d.month === payload.value);
                const isHighlight = point?.month === highlightMonth;
                return (
                  <text
                    x={x}
                    y={y}
                    dy={12}
                    textAnchor="middle"
                    fill={isHighlight ? "#E8EDF5" : COLOR_AXIS}
                    fontSize={10}
                    fontWeight={isHighlight ? 600 : 400}
                  >
                    {point?.label}
                  </text>
                );
              }}
              axisLine={{ stroke: COLOR_GRID }}
              tickLine={false}
            />
            <YAxis
              domain={axis.domain}
              ticks={axis.ticks}
              allowDataOverflow
              tick={{ fill: COLOR_AXIS, fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              width={32}
              tickFormatter={axisTickLabel}
            />
            <Tooltip
              cursor={{ fill: "rgba(255,255,255,0.04)" }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const row = payload[0].payload as MonthlyChartPoint;
                return (
                  <div className="rounded-lg border-[0.5px] border-rz-border bg-rz-elevated px-3 py-2 text-xs shadow-lg">
                    <p className="text-rz-text">{formatMonthLabel(row.month)}</p>
                    <p className="mt-0.5 font-medium rz-tabular text-rz-green">
                      รายรับ {formatMoney(row.incomeDisplay, currency)}
                    </p>
                    <p className="font-medium rz-tabular text-rz-red">
                      รายจ่าย {formatMoney(row.expenseDisplay, currency)}
                    </p>
                    <p className="mt-1 text-rz-hint">แตะเพื่อดูรายละเอียด</p>
                  </div>
                );
              }}
            />
            {SERIES.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                radius={[3, 3, 0, 0]}
                minPointSize={minBarSize}
                isAnimationActive={false}
              >
                {data.map((entry) => (
                  <Cell
                    key={`${s.key}-${entry.month}`}
                    fill={s.color}
                    fillOpacity={highlightMonth && entry.month !== highlightMonth ? 0.65 : 1}
                  />
                ))}
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <span className="sr-only">กราฟรายรับและรายจ่ายรายเดือน แตะเดือนเพื่อดูรายละเอียด</span>
    </div>
  );
}
