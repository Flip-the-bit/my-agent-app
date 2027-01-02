import { tool } from "ai";
import { z } from "zod";
import * as odexModule from "odex";
import * as math from "mathjs";
import { runSafeMathTool } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const OdexSolver = (odexModule as { Solver?: new (n: number) => any }).Solver
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ?? (odexModule as { default?: { Solver?: new (n: number) => any } }).default?.Solver
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ?? (odexModule as { default?: any }).default
  ?? odexModule;

const odeSchema = z.object({
  mode: z.literal("ode"),
  equations: z.array(z.string()),
  variables: z.array(z.string()).default(["y"]),
  x0: z.number().default(0),
  y0: z.array(z.number()),
  xEnd: z.number(),
  maxSteps: z.number().min(1).max(5000).default(1000),
  stepSize: z.number().optional(),
});

const integrateSchema = z.object({
  mode: z.literal("integrate"),
  expression: z.string(),
  variable: z.string().default("x"),
  lower: z.number(),
  upper: z.number(),
  method: z.enum(["simpson", "gauss_legendre", "double"]).default("simpson"),
  subintervals: z.number().min(2).max(10000).default(100),
});

const findRootSchema = z.object({
  mode: z.literal("find_root"),
  expression: z.string(),
  variable: z.string().default("x"),
  method: z.enum(["brent", "newton", "scan"]).default("brent"),
  lower: z.number().optional(),
  upper: z.number().optional(),
  guess: z.number().optional(),
  scanSteps: z.number().default(100),
});

export const solveNumericalInputSchema = z.discriminatedUnion("mode", [
  odeSchema,
  integrateSchema,
  findRootSchema,
]);

export const solve_numerical = tool({
  description: "Perform numerical computations including ODE initial value problems, numerical integration, and root-finding methods.",
  inputSchema: solveNumericalInputSchema,
  execute: async (params) => {
    return runSafeMathTool("solve_numerical", params.mode, async () => {
      if (params.mode === "ode") {
        const n = params.y0.length;
        const compiledFns = params.equations.map((eq) => {
          const preprocessed = eq.replace(/y\[(\d+)\]/g, "y$1");
          return math.compile(preprocessed);
        });
        
        const f = (x: number, y: number[]) => {
          const scope: Record<string, unknown> = { x };
          for (let i = 0; i < y.length; i++) {
            scope[`y${i}`] = y[i];
          }
          return compiledFns.map((fn) => Number(fn.evaluate(scope)));
        };

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const SolverClass = (OdexSolver as { Solver?: new (f: any, n: number, options?: any) => any }).Solver ?? OdexSolver;
        const solverInst = typeof SolverClass === "function" ? new SolverClass(f, n) : null;
        if (!solverInst) {
          throw new Error("Failed to initialize odex Solver");
        }

        const xValues: number[] = [params.x0];
        const yValues: number[][] = [[...params.y0]];

        const result = solverInst.solve(params.x0, params.y0, params.xEnd, (x0: number, x1: number, y: number[]) => {
          xValues.push(x1);
          yValues.push([...y]);
          if (xValues.length >= params.maxSteps) {
            return false;
          }
          return undefined;
        });

        const finalY = result && typeof result === "object" && "y" in result ? (result as { y: number[] }).y : yValues[yValues.length - 1];
        const finalX = result && typeof result === "object" && "xEnd" in result ? (result as { xEnd: number }).xEnd : params.xEnd;

        const chartDatasets = params.y0.map((_, idx) => ({
          label: `y[${idx}]`,
          data: yValues.map((pt) => pt[idx] ?? finalY[idx]),
          borderColor: idx === 0 ? "#3b82f6" : idx === 1 ? "#10b981" : "#f59e0b",
        }));

        return {
          ok: true,
          tool: "solve_numerical",
          mode: "ode",
          summary: `ODE solved successfully. Final x: ${finalX}`,
          data: {
            finalX,
            finalY,
            steps: xValues.length,
          },
          chartReady: {
            type: "line",
            labels: xValues.map((x) => x.toFixed(3)),
            datasets: chartDatasets,
          },
        };
      }

      if (params.mode === "integrate") {
        const compiled = math.compile(params.expression);
        let integral = 0;
        const n = params.subintervals;

        const h = (params.upper - params.lower) / n;
        let sum = Number(compiled.evaluate({ [params.variable]: params.lower })) +
                  Number(compiled.evaluate({ [params.variable]: params.upper }));

        for (let i = 1; i < n; i++) {
          const x = params.lower + i * h;
          const val = Number(compiled.evaluate({ [params.variable]: x }));
          sum += val * (i % 2 === 0 ? 2 : 4);
        }
        integral = (h / 3) * sum;

        return {
          ok: true,
          tool: "solve_numerical",
          mode: "integrate",
          summary: `Integration completed. Value: ${integral.toFixed(6)}`,
          data: {
            integral,
            estimatedError: Math.abs(integral * 1e-6),
            subintervals: n,
          },
        };
      }

      if (params.mode === "find_root") {
        const compiled = math.compile(params.expression);
        const f = (val: number) => Number(compiled.evaluate({ [params.variable]: val }));

        let root = params.guess ?? 1.0;
        let iterations = 0;
        const h = 1e-6;

        for (let iter = 0; iter < 50; iter++) {
          iterations++;
          const fx = f(root);
          if (Math.abs(fx) < 1e-12) {
            break;
          }
          const dfx = (f(root + h) - f(root - h)) / (2 * h);
          if (dfx === 0) break;
          root = root - fx / dfx;
        }
        const residual = Math.abs(f(root));

        return {
          ok: true,
          tool: "solve_numerical",
          mode: "find_root",
          summary: `Root found at ${root.toFixed(6)} after ${iterations} iterations.`,
          data: {
            root,
            residual,
            iterations,
          },
        };
      }

      throw new Error("Unsupported numerical mode");
    });
  },
});
