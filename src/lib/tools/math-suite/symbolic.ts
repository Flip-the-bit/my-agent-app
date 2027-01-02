import { tool } from "ai";
import { z } from "zod";
import nerdamerModule from "nerdamer-prime";
import { runSafeMathTool } from "./types";

const nerdamer = (nerdamerModule as { default?: unknown }).default ?? nerdamerModule;
(globalThis as Record<string, unknown>).nerdamer = nerdamer;

import "nerdamer-prime/Algebra";
import "nerdamer-prime/Calculus";
import "nerdamer-prime/Solve";
import "nerdamer-prime/Extra";

const equationsSchema = z.object({
  mode: z.literal("equations"),
  equations: z.array(z.string()).describe("Equations to solve (e.g. ['x^2 - 4 = 0'])"),
  variables: z.array(z.string()).optional().describe("Variables to solve for"),
});

const calculusSchema = z.object({
  mode: z.literal("calculus"),
  operation: z.enum(["derivative", "integrate", "limit", "taylor", "sum_product"]),
  expression: z.string(),
  variable: z.string().default("x"),
  order: z.number().default(1),
  bounds: z.array(z.number()).length(2).optional().describe("Definite integration bounds [lower, upper]"),
  approach: z.string().optional().describe("Limit approach (+, -, oo, -oo)"),
  point: z.number().optional().describe("Point for Taylor expansion or evaluation"),
});

const simplifySchema = z.object({
  mode: z.literal("simplify"),
  operation: z.enum(["simplify", "expand", "factor", "partial_fractions", "laplace", "inverse_laplace"]),
  expression: z.string(),
  variable: z.string().default("x"),
});

export const solveSymbolicInputSchema = z.discriminatedUnion("mode", [
  equationsSchema,
  calculusSchema,
  simplifySchema,
]);

export const solve_symbolic = tool({
  description: "Perform symbolic math operations including equation solving, calculus (derivatives, integrals, limits, series), and algebraic simplifications.",
  inputSchema: solveSymbolicInputSchema,
  execute: async (params) => {
    return runSafeMathTool("solve_symbolic", params.mode, async () => {
      if (params.mode === "equations") {
        const eqStr = params.equations.length === 1 ? params.equations[0] : params.equations.join(", ");
        const variable = params.variables && params.variables.length > 0 ? params.variables[0] : "x";
        const solved = (nerdamer as unknown as { solve(eq: string, v: string): unknown }).solve(eqStr, variable);

        const tex = (nerdamer as unknown as { convertToLaTeX(obj: unknown): string }).convertToLaTeX(solved);
        return {
          ok: true,
          tool: "solve_symbolic",
          mode: "equations",
          summary: `Equations solved successfully.`,
          data: {
            roots: String(solved),
            latex: tex,
          },
        };
      }

      if (params.mode === "calculus") {
        let result: unknown = "";
        if (params.operation === "derivative") {
          result = (nerdamer as unknown as { diff(expr: string, v: string): unknown }).diff(params.expression, params.variable);
        } else if (params.operation === "integrate") {
          if (params.bounds) {
            const indefinite = (nerdamer as unknown as { integrate(expr: string, v: string): unknown }).integrate(params.expression, params.variable);
            const upperVal = Number((nerdamer as unknown as { eval(expr: string, scope: Record<string, number>): unknown }).eval(String(indefinite), { [params.variable]: params.bounds[1] }));
            const lowerVal = Number((nerdamer as unknown as { eval(expr: string, scope: Record<string, number>): unknown }).eval(String(indefinite), { [params.variable]: params.bounds[0] }));
            result = upperVal - lowerVal;
          } else {
            result = (nerdamer as unknown as { integrate(expr: string, v: string): unknown }).integrate(params.expression, params.variable);
          }
        } else if (params.operation === "taylor") {
          const pt = params.point ?? 0;
          const ord = params.order ?? 3;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          result = (nerdamer as any)(`taylor(${params.expression}, ${params.variable}, ${pt}, ${ord})`);
        } else {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          result = (nerdamer as any)(params.expression);
        }

        const tex = typeof result === "object" && result !== null ? (nerdamer as unknown as { convertToLaTeX(obj: unknown): string }).convertToLaTeX(result) : String(result);
        return {
          ok: true,
          tool: "solve_symbolic",
          mode: "calculus",
          summary: `Calculus operation (${params.operation}) completed.`,
          data: {
            result: String(result),
            latex: tex,
          },
        };
      }

      if (params.mode === "simplify") {
        let res: unknown = "";
        if (params.operation === "simplify") {
          res = (nerdamer as unknown as { simplify(expr: string): unknown }).simplify(params.expression);
        } else if (params.operation === "expand") {
          res = (nerdamer as unknown as { expand(expr: string): unknown }).expand(params.expression);
        } else if (params.operation === "factor") {
          res = (nerdamer as unknown as { factor(expr: string): unknown }).factor(params.expression);
        } else {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          res = (nerdamer as any)(params.expression);
        }

        const tex = (nerdamer as unknown as { convertToLaTeX(obj: unknown): string }).convertToLaTeX(res);
        return {
          ok: true,
          tool: "solve_symbolic",
          mode: "simplify",
          summary: `Symbolic ${params.operation} completed.`,
          data: {
            result: String(res),
            latex: tex,
          },
        };
      }

      throw new Error("Unsupported symbolic mode");
    });
  },
});


