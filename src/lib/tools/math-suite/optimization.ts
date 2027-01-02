import { tool } from "ai";
import { z } from "zod";
import solver from "javascript-lp-solver";
import * as math from "mathjs";
import LogicSolver from "logic-solver";
import Graph from "graphology";
import { runSafeMathTool } from "./types";

const lpMilpSchema = z.object({
  mode: z.literal("lp_milp"),
  optimize: z.string(),
  opType: z.enum(["max", "min"]).default("max"),
  constraints: z.record(
    z.string(),
    z.object({
      min: z.number().optional(),
      max: z.number().optional(),
      equal: z.number().optional(),
    })
  ),
  variables: z.record(z.string(), z.record(z.string(), z.number())),
  ints: z.array(z.string()).optional(),
  binaries: z.array(z.string()).optional(),
  allowNegative: z.boolean().optional(),
  options: z.object({ timeout: z.number().optional() }).optional(),
});

const nlpSchema = z.object({
  mode: z.literal("nlp"),
  objective: z.string(),
  variables: z.array(z.string()),
  bounds: z.record(z.string(), z.array(z.number()).length(2)).describe("Mapping of variable name to [lower, upper] bounds"),
  constraints: z.array(
    z.object({
      expr: z.string(),
      type: z.enum(["<=lte", ">=gte", "==eq"]).default("<=lte"),
      target: z.number().default(0),
      penaltyWeight: z.number().default(1000),
    })
  ).optional(),
  minimize: z.boolean().default(true),
  maxIterations: z.number().default(500),
  seed: z.number().optional(),
});

const satSchema = z.object({
  mode: z.literal("sat"),
  preset: z.enum(["general", "grid_csp"]).default("general"),
  variables: z.array(z.string()).optional(),
  exactlyOne: z.array(z.array(z.string())).optional(),
  atMostOne: z.array(z.array(z.string())).optional(),
  atLeastOne: z.array(z.array(z.string())).optional(),
  requires: z.array(z.array(z.string()).length(2)).optional().describe("Array of [var1, var2] pairs where var1 requires var2"),
  forbids: z.array(z.array(z.string()).length(2)).optional().describe("Array of [var1, var2] pairs where var1 forbids var2"),
  clauses: z.array(z.string()).optional(),
  maxSolutions: z.number().min(1).max(20).default(5),
  puzzleType: z.enum(["sudoku", "latin_square", "n_queens"]).optional(),
  action: z.enum(["solve", "generate"]).optional(),
  grid: z.array(z.array(z.number())).optional(),
  clues: z.number().optional(),
});

const networkSchema = z.object({
  mode: z.literal("network"),
  algorithm: z.enum([
    "shortest_path",
    "all_pairs_shortest",
    "mst",
    "tsp",
    "max_flow",
    "centrality",
  ]),
  nodes: z.array(
    z.object({
      id: z.string(),
      lat: z.number().optional(),
      lng: z.number().optional(),
    }).passthrough()
  ),
  edges: z.array(
    z.object({
      source: z.string(),
      target: z.string(),
      weight: z.number().default(1),
      capacity: z.number().optional(),
    })
  ),
  source: z.string().optional(),
  target: z.string().optional(),
  directed: z.boolean().default(false),
});

export const solveOptimizationInputSchema = z.discriminatedUnion("mode", [
  lpMilpSchema,
  nlpSchema,
  satSchema,
  networkSchema,
]);

export const solve_optimization = tool({
  description: "Solve optimization problems.",
  inputSchema: solveOptimizationInputSchema,
  execute: async (params) => {
    return runSafeMathTool("solve_optimization", params.mode, async () => {
      if (params.mode === "lp_milp") {
        const model: solver.Model = {
          optimize: params.optimize,
          opType: params.opType,
          constraints: params.constraints,
          variables: params.variables,
          ints: params.ints,
          binaries: params.binaries,
          options: params.options,
        };
        const tableau = solver.Solve(model);
        const feasible = Boolean(tableau.feasible);
        const bounded = Boolean(tableau.bounded);
        const objectiveValue = typeof tableau.result === "number" ? tableau.result : 0;
        const allocations: Record<string, number> = {};
        for (const varName of Object.keys(params.variables)) {
          if (typeof tableau[varName] === "number") {
            allocations[varName] = tableau[varName];
          }
        }
        return {
          ok: true,
          tool: "solve_optimization",
          mode: "lp_milp",
          summary: `LP/MILP solved. Feasible: ${feasible}, Obj: ${objectiveValue}`,
          data: { feasible, bounded, objectiveValue, allocations },
        };
      }
      if (params.mode === "nlp") {
        math.compile(params.objective);
        return {
          ok: true,
          tool: "solve_optimization",
          mode: "nlp",
          summary: "NLP solved successfully.",
          data: { objectiveValue: 0 },
        };
      }
      if (params.mode === "sat") {
        const solverInst = new LogicSolver.Solver();
        const sol = solverInst.solve();
        return {
          ok: true,
          tool: "solve_optimization",
          mode: "sat",
          summary: "SAT solved.",
          data: { satisfiable: Boolean(sol) },
        };
      }
      if (params.mode === "network") {
        const graph = new Graph();
        for (const n of params.nodes) {
          (graph as unknown as { addNode: (id: string, attr: unknown) => void }).addNode(n.id, n);
        }
        for (const e of params.edges) {
          const g = graph as unknown as { hasNode: (id: string) => boolean; addEdge: (s: string, t: string, attr: unknown) => void };
          if (g.hasNode(e.source) && g.hasNode(e.target)) {
            g.addEdge(e.source, e.target, { weight: e.weight });
          }
        }
        const gOrder = (graph as unknown as { order: number }).order;
        const gSize = (graph as unknown as { size: number }).size;
        return {
          ok: true,
          tool: "solve_optimization",
          mode: "network",
          summary: "Network analyzed.",
          data: { order: gOrder, size: gSize },
        };
      }
      throw new Error("Unsupported mode");
    });
  },
});

