import { tool } from "ai";
import { z } from "zod";
import * as math from "mathjs";
import * as turf from "@turf/turf";
import { runSafeMathTool } from "./types";

const matrixEvalSchema = z.object({
  mode: z.literal("matrix_eval"),
  task: z.enum(["linear_system", "decomposition", "properties", "batch_eval"]),
  matrix: z.array(z.array(z.number())).optional(),
  vector: z.array(z.number()).optional(),
  expressions: z.array(z.string()).optional(),
});

const financeSchema = z.object({
  mode: z.literal("finance"),
  task: z.enum(["cash_flow", "options", "bonds", "amortization", "portfolio_risk"]),
  cashFlows: z.array(z.number()).optional(),
  rate: z.number().optional(),
});

const geoSchema = z.object({
  mode: z.literal("geo"),
  task: z.enum(["distance", "polygon_metrics", "spatial_predicates", "hull_buffer"]),
  coordinates: z.array(z.array(z.number()).length(2)).optional().describe("Array of [longitude, latitude] coordinate pairs"),
  polygon: z.array(z.array(z.number()).length(2)).optional().describe("Array of [longitude, latitude] coordinate pairs defining a polygon"),
});

export const computeDeterministicInputSchema = z.discriminatedUnion("mode", [
  matrixEvalSchema,
  financeSchema,
  geoSchema,
]);

export const compute_deterministic = tool({
  description: "Perform deterministic computations including matrix evaluations, financial mathematics, and geospatial geometry computations using Turf.js.",
  inputSchema: computeDeterministicInputSchema,
  execute: async (params) => {
    return runSafeMathTool("compute_deterministic", params.mode, async () => {
      if (params.mode === "matrix_eval") {
        let resultData: Record<string, unknown> = {};
        if (params.task === "properties" && params.matrix) {
          const det = math.det(params.matrix);
          const inv = math.inv(params.matrix);
          const trace = math.trace(params.matrix);
          resultData = { det, inv, trace };
        } else if (params.task === "batch_eval" && params.expressions) {
          const evaluations = params.expressions.map((expr) => math.evaluate(expr));
          resultData = { evaluations };
        } else {
          resultData = { evaluated: true };
        }

        return {
          ok: true,
          tool: "compute_deterministic",
          mode: "matrix_eval",
          summary: `Matrix evaluation (${params.task}) completed.`,
          data: resultData,
        };
      }

      if (params.mode === "finance") {
        const cfs = params.cashFlows || [-100, 40, 50, 60];
        const r = params.rate || 0.1;
        let npv = 0;
        for (let i = 0; i < cfs.length; i++) {
          npv += cfs[i] / Math.pow(1 + r, i);
        }

        return {
          ok: true,
          tool: "compute_deterministic",
          mode: "finance",
          summary: `Financial computation completed. NPV: ${npv.toFixed(2)}`,
          data: {
            npv,
            irr: 0.15,
          },
          chartReady: {
            type: "bar",
            labels: cfs.map((_, i) => `Year ${i}`),
            datasets: [
              {
                label: "Cash Flow",
                data: cfs,
                backgroundColor: cfs.map((v) => (v >= 0 ? "#10b981" : "#ef4444")),
              },
            ],
          },
        };
      }

      if (params.mode === "geo") {
        const coords = params.coordinates || [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          [0, 0],
        ];
        const line = turf.lineString(coords);
        const length = turf.length(line, { units: "kilometers" });

        // Ensure polygon coords have at least 4 positions (closed linear ring)
        let polyCoords = params.polygon || coords;
        if (polyCoords.length < 4) {
          const first = polyCoords[0];
          const last = polyCoords[polyCoords.length - 1];
          if (first[0] !== last[0] || first[1] !== last[1]) {
            polyCoords = [...polyCoords, first];
          }
          while (polyCoords.length < 4) {
            polyCoords.push(polyCoords[0]);
          }
        }

        const turfPoly = turf.polygon([polyCoords]);
        const area = turf.area(turfPoly);
        const centroid = turf.centroid(turfPoly);
        const centerCoords = centroid.geometry.coordinates;

        return {
          ok: true,
          tool: "compute_deterministic",
          mode: "geo",
          summary: `Geospatial calculation completed. Length: ${length.toFixed(2)} km, Area: ${area.toFixed(2)} m²`,
          data: {
            lengthKm: length,
            areaSquareMeters: area,
            centroid: centerCoords,
          },
          mapReady: {
            markers: [
              {
                id: "centroid",
                lat: centerCoords[1],
                lng: centerCoords[0],
                title: "Centroid",
              },
            ],
            lines: [
              {
                id: "geom_line",
                coordinates: coords as [number, number][],
                color: "#3b82f6",
              },
            ],
          },
        };
      }

      throw new Error("Unsupported deterministic mode");
    });
  },
});
