"use client";

import React, { useState, useMemo } from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  RadarChart,
  Radar,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
} from "recharts";
import { BarChart3, Download } from "lucide-react";

export interface ChartSeries {
  key: "value1" | "value2" | "value3" | "value4";
  label: string;
  color: string;
}

export interface ChartDataPoint {
  label: string;
  value1: number;
  value2?: number;
  value3?: number;
  value4?: number;
}

export interface InteractiveChartProps {
  title: string;
  subtitle?: string;
  chartType?: "bar" | "line" | "area" | "pie" | "radar";
  xAxisLabel?: string;
  yAxisLabel?: string;
  series?: ChartSeries[];
  data?: ChartDataPoint[];
}

const FALLBACK_COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4"];

export default function InteractiveChart({
  title,
  subtitle,
  chartType = "bar",
  xAxisLabel,
  yAxisLabel,
  series = [],
  data = [],
}: InteractiveChartProps) {
  const [activeType, setActiveType] = useState<"bar" | "line" | "area" | "pie" | "radar">(chartType || "bar");

  const safeData = useMemo(() => (Array.isArray(data) ? data : []), [data]);
  const safeSeries = useMemo(() => (Array.isArray(series) ? series : []), [series]);

  const handleDownloadCsv = () => {
    if (safeData.length === 0) return;
    const headers = ["Label", ...safeSeries.map((s) => s.label || s.key)];
    const rows = safeData.map((row) => [
      `"${String(row.label ?? "").replace(/"/g, '""')}"`,
      ...safeSeries.map((s) => {
        const val = row[s.key];
        return val !== undefined && val !== null ? val : "";
      }),
    ]);

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-data.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const firstSeriesKey = safeSeries[0]?.key ?? "value1";

  return (
    <div className="my-4 flex flex-col w-full overflow-hidden rounded-xl border border-slate-700/80 bg-slate-950 shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-3 border-b border-slate-800 text-xs text-slate-200 w-full">
        <div className="flex items-center gap-2.5 truncate">
          <div className="p-1 rounded bg-indigo-500/20 text-indigo-400">
            <BarChart3 className="h-4 w-4" />
          </div>
          <div>
            <div className="font-semibold text-sm text-slate-100 truncate">{title}</div>
            {subtitle && <div className="text-slate-400 text-xs">{subtitle}</div>}
          </div>
          <div className="ml-2 bg-slate-800 px-2 py-0.5 rounded-full text-slate-400 text-xs shrink-0">
            {safeData.length} pts
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg bg-slate-800/80 p-0.5 border border-slate-700/60">
            {(["bar", "line", "area", "pie", "radar"] as const).map((type) => (
              <button
                key={type}
                onClick={() => setActiveType(type)}
                className={`px-2 py-1 rounded text-xs capitalize transition-colors ${
                  activeType === type
                    ? "bg-indigo-600 text-white font-medium shadow"
                    : "text-slate-300 hover:text-white hover:bg-slate-700/50"
                }`}
              >
                {type}
              </button>
            ))}
          </div>

          <button
            onClick={handleDownloadCsv}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs transition-colors shrink-0"
            title="Download CSV"
          >
            <Download className="h-3 w-3" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      <div className="p-4 w-full bg-slate-950">
        <div style={{ width: "100%", height: 360 }}>
          <ResponsiveContainer width="100%" height={360}>
            {activeType === "bar" ? (
              <BarChart data={safeData} margin={{ top: 10, right: 20, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} stroke="#64748b" />
                <XAxis dataKey="label" stroke="#94a3b8" fontSize={12} label={xAxisLabel ? { value: xAxisLabel, position: "insideBottom", offset: -10, fill: "#94a3b8", fontSize: 12 } : undefined} />
                <YAxis stroke="#94a3b8" fontSize={12} label={yAxisLabel ? { value: yAxisLabel, angle: -90, position: "insideLeft", fill: "#94a3b8", fontSize: 12 } : undefined} />
                <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", borderRadius: "8px", color: "#f8fafc", fontSize: "12px" }} itemStyle={{ color: "#f8fafc" }} />
                <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }} />
                {safeSeries.map((s, idx) => (
                  <Bar key={s.key} dataKey={s.key} name={s.label || s.key} fill={s.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length]} radius={[4, 4, 0, 0]} />
                ))}
              </BarChart>
            ) : activeType === "line" ? (
              <LineChart data={safeData} margin={{ top: 10, right: 20, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} stroke="#64748b" />
                <XAxis dataKey="label" stroke="#94a3b8" fontSize={12} label={xAxisLabel ? { value: xAxisLabel, position: "insideBottom", offset: -10, fill: "#94a3b8", fontSize: 12 } : undefined} />
                <YAxis stroke="#94a3b8" fontSize={12} label={yAxisLabel ? { value: yAxisLabel, angle: -90, position: "insideLeft", fill: "#94a3b8", fontSize: 12 } : undefined} />
                <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", borderRadius: "8px", color: "#f8fafc", fontSize: "12px" }} itemStyle={{ color: "#f8fafc" }} />
                <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }} />
                {safeSeries.map((s, idx) => (
                  <Line key={s.key} type="monotone" dataKey={s.key} name={s.label || s.key} stroke={s.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length]} strokeWidth={2.5} dot={{ r: 4, fill: s.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length] }} activeDot={{ r: 6 }} />
                ))}
              </LineChart>
            ) : activeType === "area" ? (
              <AreaChart data={safeData} margin={{ top: 10, right: 20, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} stroke="#64748b" />
                <XAxis dataKey="label" stroke="#94a3b8" fontSize={12} label={xAxisLabel ? { value: xAxisLabel, position: "insideBottom", offset: -10, fill: "#94a3b8", fontSize: 12 } : undefined} />
                <YAxis stroke="#94a3b8" fontSize={12} label={yAxisLabel ? { value: yAxisLabel, angle: -90, position: "insideLeft", fill: "#94a3b8", fontSize: 12 } : undefined} />
                <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", borderRadius: "8px", color: "#f8fafc", fontSize: "12px" }} itemStyle={{ color: "#f8fafc" }} />
                <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }} />
                {safeSeries.map((s, idx) => {
                  const color = s.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length];
                  return (
                    <Area key={s.key} type="monotone" dataKey={s.key} name={s.label || s.key} stroke={color} fill={color} fillOpacity={0.25} strokeWidth={2} />
                  );
                })}
              </AreaChart>
            ) : activeType === "pie" ? (
              <PieChart margin={{ top: 10, right: 20, left: 0, bottom: 10 }}>
                <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", borderRadius: "8px", color: "#f8fafc", fontSize: "12px" }} itemStyle={{ color: "#f8fafc" }} />
                <Legend wrapperStyle={{ fontSize: "12px" }} />
                <Pie
                  data={safeData}
                  dataKey={firstSeriesKey}
                  nameKey="label"
                  cx="50%"
                  cy="50%"
                  outerRadius={110}
                  label={({ name, percent }) => `${name}: ${((percent ?? 0) * 100).toFixed(0)}%`}
                  labelLine={{ stroke: "#64748b" }}
                >
                  {safeData.map((_, index) => {
                    const cellColor = safeSeries[index]?.color || FALLBACK_COLORS[index % FALLBACK_COLORS.length];
                    return <Cell key={`cell-${index}`} fill={cellColor} stroke="#0f172a" strokeWidth={2} />;
                  })}
                </Pie>
              </PieChart>
            ) : (
              <RadarChart data={safeData} margin={{ top: 10, right: 20, left: 20, bottom: 10 }}>
                <PolarGrid stroke="#334155" />
                <PolarAngleAxis dataKey="label" stroke="#94a3b8" fontSize={12} />
                <PolarRadiusAxis stroke="#64748b" fontSize={10} />
                <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", borderRadius: "8px", color: "#f8fafc", fontSize: "12px" }} itemStyle={{ color: "#f8fafc" }} />
                <Legend wrapperStyle={{ fontSize: "12px" }} />
                {safeSeries.map((s, idx) => {
                  const color = s.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length];
                  return (
                    <Radar key={s.key} name={s.label || s.key} dataKey={s.key} stroke={color} fill={color} fillOpacity={0.25} />
                  );
                })}
              </RadarChart>
            )}
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
