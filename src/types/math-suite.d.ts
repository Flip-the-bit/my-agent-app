declare module "javascript-lp-solver" {
  export interface Tableau {
    table: Record<string, unknown>;
    feasible: boolean;
    bounded: boolean;
    result: number;
    [key: string]: unknown;
  }

  export interface Model {
    optimize: string;
    opType: string;
    constraints: Record<string, Record<string, number>>;
    variables: Record<string, Record<string, number>>;
    ints?: Record<string, number> | string[];
    binaries?: Record<string, number> | string[];
    options?: Record<string, unknown>;
  }

  export function Solve(model: Model, precision?: number): Tableau;
  export namespace Solve {
    function json(model: Model): Tableau;
  }
}

declare module "logic-solver" {
  export class Solver {
    require(...clauses: unknown[]): void;
    solve(): Solution | null;
    solveAll(callback?: (solution: Solution) => boolean | void): Solution[];
  }

  export class Solution {
    evaluate(varName: string): boolean;
    getTrueVars(): string[];
    getFalseVars(): string[];
    getMap(): Record<string, boolean>;
  }

  export function formula(...args: unknown[]): unknown;
  export function and(...args: unknown[]): unknown;
  export function or(...args: unknown[]): unknown;
  export function not(arg: unknown): unknown;
  export function implies(a: unknown, b: unknown): unknown;
  export function equivalent(a: unknown, b: unknown): unknown;
  export function atMost(k: number, ...vars: unknown[]): unknown;
  export function atLeast(k: number, ...vars: unknown[]): unknown;
  export function exactly(k: number, ...vars: unknown[]): unknown;
}

declare module "odex" {
  export class Solver {
    constructor(n: number);
    denseOutput(enabled: boolean): this;
    solve(
      f: (x: number, y: number[], dydx: number[]) => void,
      x0: number,
      y0: number[],
      xEnd: number,
      stepSize?: number
    ): { x: number; y: number[] };
    onStep(callback: (x: number, y: number[]) => boolean | void): this;
  }
}

declare module "jstat" {
  const jstat: {
    [key: string]: unknown;
    (data: number[] | number): unknown;
    normal: {
      pdf(x: number, mean: number, stdDev: number): number;
      cdf(x: number, mean: number, stdDev: number): number;
      inv(p: number, mean: number, stdDev: number): number;
      sample(mean: number, stdDev: number): number;
    };
    studentt: {
      pdf(x: number, dof: number): number;
      cdf(x: number, dof: number): number;
      inv(p: number, dof: number): number;
    };
    chisquare: {
      pdf(x: number, dof: number): number;
      cdf(x: number, dof: number): number;
      inv(p: number, dof: number): number;
    };
    anova: {
      test(...groups: number[][]): number;
    };
  };
  export = jstat;
}

declare module "fft.js" {
  class FFT {
    constructor(size: number);
    createComplexArray(): Float64Array;
    completeSpectrum(out: Float64Array): void;
    transform(out: Float64Array, input: Float64Array | number[]): void;
    inverseTransform(out: Float64Array, input: Float64Array): void;
  }
  export = FFT;
}

declare module "nerdamer-prime" {
  const nerdamer: {
    (expr: string, substitutions?: Record<string, string | number>, handling?: string[]): unknown;
    set(setting: string, value: unknown): unknown;
    get(setting: string): unknown;
    eval(expr: string, substitutions?: Record<string, string | number>): unknown;
    diff(expr: string, variable?: string): unknown;
    integrate(expr: string, variable?: string): unknown;
    solve(expr: string, variable?: string): unknown;
    factor(expr: string): unknown;
    expand(expr: string): unknown;
    simplify(expr: string): unknown;
    numeric(expr: string): unknown;
    convertToLaTeX(expr: unknown): string;
  };
  export = nerdamer;
}

declare module "nerdamer-prime/Algebra" {
  const algebra: unknown;
  export = algebra;
}

declare module "nerdamer-prime/Calculus" {
  const calculus: unknown;
  export = calculus;
}

declare module "nerdamer-prime/Solve" {
  const solve: unknown;
  export = solve;
}

declare module "nerdamer-prime/Extra" {
  const extra: unknown;
  export = extra;
}

