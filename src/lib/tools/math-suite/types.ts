export type MathToolName =
  | "solve_optimization"
  | "solve_numerical"
  | "solve_symbolic"
  | "analyze_stochastic"
  | "compute_deterministic";

export interface MapMarker {
  id?: string;
  lat: number;
  lng: number;
  title?: string;
  description?: string;
  color?: string;
}

export interface MapLine {
  id?: string;
  coordinates: [number, number][]; // [lng, lat] or [lat, lng]
  color?: string;
  width?: number;
}

export interface MapPolygon {
  id?: string;
  coordinates: [number, number][][];
  fillColor?: string;
  strokeColor?: string;
}

export interface MapReadyPayload {
  markers?: MapMarker[];
  lines?: MapLine[];
  polygons?: MapPolygon[];
}

export interface MathToolResult {
  ok: boolean;
  tool: MathToolName;
  mode: string;
  summary: string;
  data: Record<string, unknown>;
  chartReady?: {
    type: "line" | "bar" | "scatter" | "pie" | "radar" | string;
    labels: string[];
    datasets: Array<{
      label: string;
      data: number[];
      backgroundColor?: string | string[];
      borderColor?: string | string[];
      [key: string]: unknown;
    }>;
    [key: string]: unknown;
  };
  mapReady?: MapReadyPayload;
  error?: string;
}

/**
 * Safely executes a math tool computation function, catching any thrown errors
 * and returning a structured failure MathToolResult instead of throwing.
 */
export async function runSafeMathTool(
  tool: MathToolName,
  mode: string,
  fn: () => Promise<MathToolResult> | MathToolResult
): Promise<MathToolResult> {
  try {
    const result = await fn();
    return result;
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      tool,
      mode,
      summary: "Computation failed",
      data: {},
      error: errorMessage,
    };
  }
}

/**
 * Creates a shared PRNG helper (Mulberry32) so simulations and multi-start
 * optimizers are reproducible.
 */
export function createSeededRng(seed: number = Date.now()): () => number {
  let s = seed >>> 0;
  return function mulberry32() {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = t ^ +Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

