/* eslint-disable @typescript-eslint/no-explicit-any */
import { solve_optimization } from "@/lib/tools/math-suite/optimization";
import { solve_numerical } from "@/lib/tools/math-suite/numerical";
import { solve_symbolic } from "@/lib/tools/math-suite/symbolic";
import { analyze_stochastic } from "@/lib/tools/math-suite/stochastic";
import { compute_deterministic } from "@/lib/tools/math-suite/deterministic";
import { MathToolResult } from "@/lib/tools/math-suite/types";

function assertResult(name: string, res: MathToolResult) {
  if (!res.ok) {
    console.error(`❌ ${name} failed:`, res.error);
    process.exitCode = 1;
  } else {
    console.log(`✅ ${name}:`, res.summary);
  }
}

async function verifyMathSuite() {
  console.log("=== VERIFYING MATH SUITE TOOLS ===");

  // 1. Optimization
  const lpRes = (await solve_optimization.execute(
    {
      mode: "lp_milp",
      optimize: "profit",
      opType: "max",
      constraints: { limit: { max: 100 } },
      variables: { x: { profit: 10, limit: 1 }, y: { profit: 15, limit: 2 } },
    },
    {} as any
  )) as MathToolResult;
  assertResult("1a. LP/MILP", lpRes);

  const nlpRes = (await solve_optimization.execute(
    {
      mode: "nlp",
      objective: "x^2 + y^2",
      variables: ["x", "y"],
      bounds: { x: [-5, 5], y: [-5, 5] },
      minimize: true,
      maxIterations: 100,
    },
    {} as any
  )) as MathToolResult;
  assertResult("1b. NLP", nlpRes);

  const satRes = (await solve_optimization.execute(
    {
      mode: "sat",
      preset: "grid_csp",
      puzzleType: "n_queens",
      grid: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]],
      maxSolutions: 1,
    },
    {} as any
  )) as MathToolResult;
  assertResult("1c. SAT N-Queens", satRes);

  const netRes = (await solve_optimization.execute(
    {
      mode: "network",
      algorithm: "shortest_path",
      nodes: [
        { id: "A", lat: 0, lng: 0 },
        { id: "B", lat: 1, lng: 1 },
      ],
      edges: [{ source: "A", target: "B", weight: 5 }],
      source: "A",
      target: "B",
      directed: false,
    },
    {} as any
  )) as MathToolResult;
  assertResult("1d. Network Shortest Path", netRes);

  // 2. Numerical
  const odeRes = (await solve_numerical.execute(
    {
      mode: "ode",
      equations: ["-y[0]"],
      variables: ["y"],
      x0: 0,
      y0: [1],
      xEnd: 1,
      maxSteps: 100,
    },
    {} as any
  )) as MathToolResult;
  assertResult("2a. Numerical ODE", odeRes);

  const intRes = (await solve_numerical.execute(
    {
      mode: "integrate",
      expression: "x^2",
      variable: "x",
      lower: 0,
      upper: 3,
      method: "simpson",
      subintervals: 100,
    },
    {} as any
  )) as MathToolResult;
  assertResult("2b. Numerical Integration", intRes);

  const rootRes = (await solve_numerical.execute(
    {
      mode: "find_root",
      expression: "x^2 - 4",
      variable: "x",
      method: "brent",
      guess: 1.5,
      scanSteps: 100,
    },
    {} as any
  )) as MathToolResult;
  assertResult("2c. Numerical Find Root", rootRes);

  // 3. Symbolic
  const symEqRes = (await solve_symbolic.execute(
    {
      mode: "equations",
      equations: ["x^2 - 4 = 0"],
    },
    {} as any
  )) as MathToolResult;
  assertResult("3a. Symbolic Equations", symEqRes);

  const symCalcRes = (await solve_symbolic.execute(
    {
      mode: "calculus",
      operation: "derivative",
      expression: "x^3",
      variable: "x",
      order: 1,
    },
    {} as any
  )) as MathToolResult;
  assertResult("3b. Symbolic Calculus", symCalcRes);

  const symSimpRes = (await solve_symbolic.execute(
    {
      mode: "simplify",
      operation: "simplify",
      expression: "x^2 + 2*x + 1",
      variable: "x",
    },
    {} as any
  )) as MathToolResult;
  assertResult("3c. Symbolic Simplify", symSimpRes);

  // 4. Stochastic
  const mcRes = (await analyze_stochastic.execute(
    {
      mode: "monte_carlo",
      trials: 100,
      distribution: "normal",
      params: { mean: 10, stdDev: 2 },
    },
    {} as any
  )) as MathToolResult;
  assertResult("4a. Stochastic Monte Carlo", mcRes);

  const markovRes = (await analyze_stochastic.execute(
    {
      mode: "markov",
      transitionMatrix: [[0.7, 0.3], [0.4, 0.6]],
      nSteps: 5,
      initialState: [1, 0],
      action: "n_step",
    },
    {} as any
  )) as MathToolResult;
  assertResult("4b. Stochastic Markov", markovRes);

  const econRes = (await analyze_stochastic.execute(
    {
      mode: "econometrics",
      estimator: "ols",
      y: [1, 2, 3],
      X: [[1], [2], [3]],
    },
    {} as any
  )) as MathToolResult;
  assertResult("4c. Stochastic Econometrics", econRes);

  // 5. Deterministic
  const finRes = (await compute_deterministic.execute(
    {
      mode: "finance",
      task: "cash_flow",
      cashFlows: [-1000, 300, 400, 500],
      rate: 0.08,
    },
    {} as any
  )) as MathToolResult;
  assertResult("5a. Deterministic Finance", finRes);

  const matrixRes = (await compute_deterministic.execute(
    {
      mode: "matrix_eval",
      task: "properties",
      matrix: [[1, 2], [3, 4]],
    },
    {} as any
  )) as MathToolResult;
  assertResult("5b. Deterministic Matrix Eval", matrixRes);

  const geoRes = (await compute_deterministic.execute(
    {
      mode: "geo",
      task: "distance",
      coordinates: [[0, 0], [1, 1]],
    },
    {} as any
  )) as MathToolResult;
  assertResult("5c. Deterministic Geo", geoRes);

  console.log("=== ALL MATH SUITE VERIFICATIONS COMPLETED ===");
}

verifyMathSuite().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});


