import { tool } from 'ai';
import { z } from 'zod';

const latLngObject = z.object({
  lng: z.number().describe("Longitude coordinate"),
  lat: z.number().describe("Latitude coordinate"),
});

export const mapTool = tool({
  description: 'Instruct Gemini to call render_map ONLY when the user explicitly asks for a map, geographic visualization, locations/markers on a map, borders/regions, or routes/connections. Never call render_map for general questions (like weather forecasts, facts, or music analysis) where a map was not requested. Gemini should supply accurate { lng, lat } coordinates directly.',
  inputSchema: z.object({
    title: z.string().describe("Short title for the map"),
    center: latLngObject.optional().describe("{ lng, lat } fallback center"),
    zoom: z.number().min(1).max(18).optional().describe("Zoom level (1=world, 4=country, 11=city)"),
    markers: z.array(
      z.object({
        id: z.string(),
        lng: z.number(),
        lat: z.number(),
        title: z.string(),
        description: z.string().optional(),
        color: z.string().optional(),
      })
    ).default([]),
    areas: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        coordinates: z.array(latLngObject).min(3).describe("Closed ring of { lng, lat } points defining the area boundary"),
        color: z.string().optional(),
        fillOpacity: z.number().min(0).max(1).optional(),
      })
    ).default([]),
    connectors: z.array(
      z.object({
        id: z.string(),
        label: z.string().optional(),
        coordinates: z.array(latLngObject).min(2).describe("Ordered { lng, lat } points connecting markers or waypoints"),
        color: z.string().optional(),
        dashed: z.boolean().optional(),
      })
    ).default([]),
  }),
  execute: async (params: {
    title: string;
    center?: { lng: number; lat: number } | [number, number];
    zoom?: number;
    markers?: Array<{ id: string; lng: number; lat: number; title: string; description?: string; color?: string }>;
    areas?: Array<{ id: string; label: string; coordinates: Array<{ lng: number; lat: number } | [number, number]>; color?: string; fillOpacity?: number }>;
    connectors?: Array<{ id: string; label?: string; coordinates: Array<{ lng: number; lat: number } | [number, number]>; color?: string; dashed?: boolean }>;
  }) => {
    // Normalize { lng, lat } objects or [lng, lat] tuples into [lng, lat] tuples for downstream components / rendering
    const normalizeCoord = (c: unknown): [number, number] => {
      if (Array.isArray(c) && c.length >= 2) {
        return [Number(c[0]), Number(c[1])];
      }
      if (c && typeof c === 'object' && c !== null && 'lng' in c && 'lat' in c) {
        const obj = c as { lng: number; lat: number };
        return [Number(obj.lng), Number(obj.lat)];
      }
      return [0, 0];
    };

    const center = params.center
      ? (Array.isArray(params.center) ? normalizeCoord(params.center) : [Number((params.center as { lng: number }).lng), Number((params.center as { lat: number }).lat)])
      : undefined;

    const markers = (params.markers || []).map((m) => ({
      ...m,
      lng: Number(m.lng),
      lat: Number(m.lat),
    }));

    const areas = (params.areas || []).map((a) => ({
      ...a,
      coordinates: (a.coordinates || []).map(normalizeCoord),
    }));

    const connectors = (params.connectors || []).map((c) => ({
      ...c,
      coordinates: (c.coordinates || []).map(normalizeCoord),
    }));

    return {
      ...params,
      center,
      markers,
      areas,
      connectors,
    };
  },
});

