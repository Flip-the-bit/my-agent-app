import { tool } from "ai";
import { z } from "zod";

export const chartTool = tool({
  description: "Instruct Gemini to ALWAYS call render_chart whenever the user asks for a chart, bar chart, line chart, area chart, pie chart, radar chart, graph, plot, or numerical comparison over time/categories (even if a country name is mentioned). Never call render_chart for plain text questions.",
  inputSchema: z.object({
    title: z.string().describe("Short title for the chart"),
    subtitle: z.string().optional().describe("Optional subtitle or unit context"),
    chartType: z.enum(["bar", "line", "area", "pie", "radar"]).describe("Initial chart type"),
    xAxisLabel: z.string().optional(),
    yAxisLabel: z.string().optional(),
    series: z.array(
      z.object({
        key: z.enum(["value1", "value2", "value3", "value4"]),
        label: z.string(),
        color: z.string().describe("Hex color like #3b82f6"),
      })
    ).min(1).max(4),
    data: z.array(
      z.object({
        label: z.string(),
        value1: z.number(),
        value2: z.number().optional(),
        value3: z.number().optional(),
        value4: z.number().optional(),
      })
    ).min(1),
  }),
  execute: async (params) => params,
});
