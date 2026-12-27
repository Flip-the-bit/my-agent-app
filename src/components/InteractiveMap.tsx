"use client";

import React, { useEffect, useRef, useMemo } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Globe, RotateCcw } from "lucide-react";

if (typeof window !== "undefined") {
  try {
    maplibregl.setWorkerUrl("/maplibre-gl-csp-worker.js");
  } catch {
    // already set
  }
}

export interface MapMarker {
  id: string;
  lng: number;
  lat: number;
  title: string;
  description?: string;
  color?: string;
}

export interface MapArea {
  id: string;
  label: string;
  coordinates: [number, number][];
  color?: string;
  fillOpacity?: number;
}

export interface MapConnector {
  id: string;
  label?: string;
  coordinates: [number, number][];
  color?: string;
  dashed?: boolean;
}

export interface InteractiveMapProps {
  title: string;
  center?: [number, number] | { lng: number; lat: number };
  zoom?: number;
  markers?: MapMarker[] | unknown[];
  areas?: MapArea[] | unknown[];
  connectors?: MapConnector[] | unknown[];
}

function normalizePoint(pt: unknown): [number, number] | null {
  if (Array.isArray(pt) && pt.length >= 2) {
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isNaN(lng) && !Number.isNaN(lat)) {
      return [lng, lat];
    }
  }
  if (pt && typeof pt === "object") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const obj = pt as any;
    const lngVal =
      obj.lng ??
      obj.lon ??
      obj.longitude ??
      (Array.isArray(obj.coordinates) ? obj.coordinates[0] : undefined);
    const latVal =
      obj.lat ??
      obj.latitude ??
      (Array.isArray(obj.coordinates) ? obj.coordinates[1] : undefined);
    const lng = Number(lngVal);
    const lat = Number(latVal);
    if (!Number.isNaN(lng) && !Number.isNaN(lat)) {
      return [lng, lat];
    }
  }
  return null;
}

function normalizeCoordList(coords: unknown): [number, number][] {
  if (!Array.isArray(coords)) return [];
  let raw = coords;
  if (raw.length > 0 && Array.isArray(raw[0]) && Array.isArray(raw[0][0])) {
    raw = raw[0];
  }
  const result: [number, number][] = [];
  for (const item of raw) {
    const pt = normalizePoint(item);
    if (pt) {
      result.push(pt);
    }
  }
  return result;
}
export default function InteractiveMap({
  title,
  center,
  zoom,
  markers = [],
  areas = [],
  connectors = [],
}: InteractiveMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);

  const normalizedCenter = useMemo((): [number, number] => normalizePoint(center) ?? [0, 20], [center]);

  const normalizedMarkers = useMemo(() => (Array.isArray(markers) ? markers : [])
    .map((m, idx) => {
      const pt =
        normalizePoint(m) ??
        (m && typeof m === "object"
          ? normalizePoint({
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              lng: (m as any).lng,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              lat: (m as any).lat,
            })
          : null);
      return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        id: (m as any).id ?? `marker-${idx}`,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        title: (m as any).title ?? "Marker",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        description: (m as any).description,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        color: (m as any).color,
        lng: pt ? pt[0] : 0,
        lat: pt ? pt[1] : 0,
        valid: pt !== null,
      };
    })
    .filter((m) => m.valid), [markers]);

  const normalizedAreas = useMemo(() => (Array.isArray(areas) ? areas : [])
    .map((a, idx) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const coords = normalizeCoordList((a as any).coordinates);
      return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        id: (a as any).id ?? `area-${idx}`,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        label: (a as any).label ?? "",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        color: (a as any).color,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        fillOpacity: (a as any).fillOpacity,
        coordinates: coords,
      };
    })
    .filter((a) => a.coordinates.length > 0), [areas]);

  const normalizedConnectors = useMemo(() => (Array.isArray(connectors) ? connectors : [])
    .map((c, idx) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const coords = normalizeCoordList((c as any).coordinates);
      return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        id: (c as any).id ?? `connector-${idx}`,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        label: (c as any).label,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        color: (c as any).color,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        dashed: (c as any).dashed,
        coordinates: coords,
      };
    })
    .filter((c) => c.coordinates.length > 0), [connectors]);

  const markerCount = normalizedMarkers.length;
  const areaCount = normalizedAreas.length;
  const connectorCount = normalizedConnectors.length;

  const handleResetView = () => {
    if (!mapRef.current) return;
    const bounds = new maplibregl.LngLatBounds();
    let hasCoords = false;

    normalizedMarkers.forEach((m) => {
      bounds.extend([m.lng, m.lat]);
      hasCoords = true;
    });

    normalizedAreas.forEach((a) => {
      a.coordinates.forEach((coord) => {
        bounds.extend(coord);
        hasCoords = true;
      });
    });

    normalizedConnectors.forEach((c) => {
      c.coordinates.forEach((coord) => {
        bounds.extend(coord);
        hasCoords = true;
      });
    });

    if (hasCoords && !zoom) {
      mapRef.current.fitBounds(bounds, { padding: 50, maxZoom: 12 });
    } else {
      mapRef.current.jumpTo({
        center: normalizedCenter,
        zoom: zoom ?? 2,
      });
    }
  };

  const mapSignature = JSON.stringify({
    title,
    center: normalizedCenter,
    zoom,
    markers: normalizedMarkers,
    areas: normalizedAreas,
    connectors: normalizedConnectors,
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const normalizedPayload = useMemo(() => ({
    normalizedCenter,
    normalizedMarkers,
    normalizedAreas,
    normalizedConnectors,
    zoom,
  }), [normalizedCenter, normalizedMarkers, normalizedAreas, normalizedConnectors, zoom]);

  useEffect(() => {
    if (!mapContainerRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: {
        version: 8,
        sources: {
          "osm-tiles": {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            attribution: "&copy; OpenStreetMap Contributors",
          },
        },
        layers: [
          {
            id: "osm-tiles-layer",
            type: "raster",
            source: "osm-tiles",
            minzoom: 0,
            maxzoom: 19,
          },
        ],
      },
      center: normalizedCenter,
      zoom: zoom ?? 2,
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");
    mapRef.current = map;

    map.on("load", () => {
      map.resize();
      // 1. Areas
      if (normalizedAreas.length > 0) {
        const areaFeatures = normalizedAreas.map((area) => {
          const ring = [...area.coordinates];
          if (
            ring.length > 0 &&
            (ring[0][0] !== ring[ring.length - 1][0] ||
              ring[0][1] !== ring[ring.length - 1][1])
          ) {
            ring.push(ring[0]);
          }

          let sumLng = 0;
          let sumLat = 0;
          area.coordinates.forEach(([lng, lat]) => {
            sumLng += lng;
            sumLat += lat;
          });
          const centroid: [number, number] =
            area.coordinates.length > 0
              ? [
                  sumLng / area.coordinates.length,
                  sumLat / area.coordinates.length,
                ]
              : [0, 0];

          return {
            type: "Feature" as const,
            properties: {
              id: area.id,
              label: area.label,
              color: area.color || "#3b82f6",
              fillOpacity: area.fillOpacity ?? 0.22,
            },
            geometry: {
              type: "Polygon" as const,
              coordinates: [ring],
            },
            centroid,
          };
        });

        const areaGeoJson: GeoJSON.FeatureCollection = {
          type: "FeatureCollection",
          features: areaFeatures.map((f) => ({
            type: "Feature",
            properties: f.properties,
            geometry: f.geometry,
          })),
        };

        map.addSource("areas-source", {
          type: "geojson",
          data: areaGeoJson,
        });

        map.addLayer({
          id: "areas-fill",
          type: "fill",
          source: "areas-source",
          paint: {
            "fill-color": ["get", "color"],
            "fill-opacity": ["get", "fillOpacity"],
          },
        });

        map.addLayer({
          id: "areas-outline",
          type: "line",
          source: "areas-source",
          paint: {
            "line-color": ["get", "color"],
            "line-width": 2,
          },
        });

        const labelFeatures: GeoJSON.FeatureCollection = {
          type: "FeatureCollection",
          features: areaFeatures.map((f) => ({
            type: "Feature",
            properties: { label: f.properties.label },
            geometry: {
              type: "Point",
              coordinates: f.centroid,
            },
          })),
        };

        map.addSource("areas-labels-source", {
          type: "geojson",
          data: labelFeatures,
        });

        map.addLayer({
          id: "areas-labels",
          type: "symbol",
          source: "areas-labels-source",
          layout: {
            "text-field": ["get", "label"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": 12,
            "text-anchor": "center",
          },
          paint: {
            "text-color": "#1e293b",
            "text-halo-color": "#ffffff",
            "text-halo-width": 1.5,
          },
        });
      }




      // 2. Connectors
      if (normalizedConnectors.length > 0) {
        const connectorFeatures = normalizedConnectors.map((connector) => ({
          type: "Feature" as const,
          properties: {
            id: connector.id,
            label: connector.label || "",
            color: connector.color || "#f59e0b",
            dashed: connector.dashed ? "true" : "false",
          },
          geometry: {
            type: "LineString" as const,
            coordinates: connector.coordinates,
          },
        }));

        const connectorGeoJson: GeoJSON.FeatureCollection = {
          type: "FeatureCollection",
          features: connectorFeatures,
        };

        map.addSource("connectors-source", {
          type: "geojson",
          data: connectorGeoJson,
        });

        map.addLayer({
          id: "connectors-line",
          type: "line",
          source: "connectors-source",
          paint: {
            "line-color": ["get", "color"],
            "line-width": 3,
            "line-dasharray": [
              "case",
              ["==", ["get", "dashed"], "true"],
              ["literal", [2, 2]],
              ["literal", [1, 0]],
            ],
          },
        });
      }

      // 3. Markers
      normalizedMarkers.forEach((m) => {
        const el = document.createElement("div");
        el.className = "custom-map-marker";
        el.style.width = "28px";
        el.style.height = "28px";
        el.style.borderRadius = "50%";
        el.style.backgroundColor = m.color || "#ef4444";
        el.style.border = "2px solid #ffffff";
        el.style.boxShadow = "0 4px 6px -1px rgba(0, 0, 0, 0.3)";
        el.style.cursor = "pointer";

        const popup = new maplibregl.Popup({ offset: 25 }).setHTML(
          `<div style="color: #0f172a; font-family: sans-serif; padding: 4px;">` +
            `<h4 style="font-weight: 700; font-size: 14px; margin-bottom: 2px;">${m.title}</h4>` +
            (m.description
              ? `<p style="font-size: 12px; color: #475569; margin: 0;">${m.description}</p>`
              : "") +
            `</div>`
        );

        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([m.lng, m.lat])
          .setPopup(popup)
          .addTo(map);

        markersRef.current.push(marker);
      });

      // 4. Auto-Fit Bounds
      const bounds = new maplibregl.LngLatBounds();
      let hasCoords = false;

      normalizedMarkers.forEach((m) => {
        bounds.extend([m.lng, m.lat]);
        hasCoords = true;
      });

      normalizedAreas.forEach((a) => {
        a.coordinates.forEach((coord) => {
          bounds.extend(coord);
          hasCoords = true;
        });
      });

      normalizedConnectors.forEach((c) => {
        c.coordinates.forEach((coord) => {
          bounds.extend(coord);
          hasCoords = true;
        });
      });

      if (hasCoords && !zoom) {
        map.fitBounds(bounds, { padding: 50, maxZoom: 12 });
      }
    });

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [
    mapSignature,
    normalizedAreas,
    normalizedCenter,
    normalizedConnectors,
    normalizedMarkers,
    zoom,
  ]);

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-slate-700/80 bg-slate-950 shadow-xl">
      <div className="flex items-center justify-between bg-slate-900 px-4 py-2.5 border-b border-slate-800 text-xs font-medium text-slate-200">
        <div className="flex items-center gap-2.5 truncate">
          <div className="p-1 rounded bg-indigo-500/20 text-indigo-400">
            <Globe className="h-4 w-4" />
          </div>
          <span className="font-semibold text-sm text-slate-100 truncate">{title}</span>
          <div className="flex items-center gap-1.5 ml-2 text-slate-400 text-xs">
            {markerCount > 0 && <span className="bg-slate-800 px-2 py-0.5 rounded-full">{markerCount} markers</span>}
            {areaCount > 0 && <span className="bg-slate-800 px-2 py-0.5 rounded-full">{areaCount} areas</span>}
            {connectorCount > 0 && <span className="bg-slate-800 px-2 py-0.5 rounded-full">{connectorCount} connectors</span>}
          </div>
        </div>
        <button
          onClick={handleResetView}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs transition-colors shrink-0 ml-2"
          title="Reset map view"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Reset View</span>
        </button>
      </div>
      <div style={{ width: "100%", height: "420px" }} className="relative">
        <div ref={mapContainerRef} className="absolute inset-0 w-full h-full" />
      </div>
    </div>
  );
}
