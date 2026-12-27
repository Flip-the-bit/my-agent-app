import { tool } from 'ai';
import { z } from 'zod';

export const mapTool = tool({
  description: 'Instruct Gemini to call render_map whenever the user asks to show places, regions, borders/zones, routes, networks, or connections on a map (world, country, or local scale). Gemini should supply accurate [longitude, latitude] coordinates directly.',
  inputSchema: z.object({
    title: z.string().describe("Short title for the map"),
    center: z.tuple([z.number(), z.number()]).optional().describe("[longitude, latitude] fallback center"),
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
        coordinates: z.array(z.tuple([z.number(), z.number()])).min(3).describe("Closed ring of [lng, lat] points defining the area boundary"),
        color: z.string().optional(),
        fillOpacity: z.number().min(0).max(1).optional(),
      })
    ).default([]),
    connectors: z.array(
      z.object({
        id: z.string(),
        label: z.string().optional(),
        coordinates: z.array(z.tuple([z.number(), z.number()])).min(2).describe("Ordered [lng, lat] points connecting markers or waypoints"),
        color: z.string().optional(),
        dashed: z.boolean().optional(),
      })
    ).default([]),
  }),
  execute: async (params) => params,
});
