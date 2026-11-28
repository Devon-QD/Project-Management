"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import {
  formatCoord,
  mapTileLayer,
  type SitePin,
} from "@/modules/projects/site-pin";

import "leaflet/dist/leaflet.css";
import "./site-map.css";

type Props = {
  pin: SitePin | null;
  settingsHref?: string;
  interactive?: boolean;
  className?: string;
  onPinChange?: (lat: number, lng: number) => void;
};

export function SiteMap({
  pin,
  settingsHref,
  interactive = false,
  className,
  onPinChange,
}: Props) {
  const el = useRef<HTMLDivElement>(null);
  const onPinChangeRef = useRef(onPinChange);
  onPinChangeRef.current = onPinChange;
  const [tilesFailed, setTilesFailed] = useState(false);

  const showMap = Boolean(pin) || interactive;
  const centerLat = pin?.lat ?? 10.5364;
  const centerLng = pin?.lng ?? -61.3119;
  const zoom = pin ? 15 : 8;

  useEffect(() => {
    if (!showMap || !el.current) return;
    let cancelled = false;
    let map: { remove: () => void; invalidateSize: () => void } | null = null;

    (async () => {
      const leaflet = await import("leaflet");
      const L = leaflet as typeof import("leaflet");
      if (cancelled || !el.current) return;

      const tiles = mapTileLayer();
      const instance = L.map(el.current, {
        center: [centerLat, centerLng],
        zoom,
        zoomControl: true,
        attributionControl: true,
        scrollWheelZoom: false,
        dragging: true,
      });
      map = instance;
      instance.zoomControl?.setPosition("topright");

      const layer = L.tileLayer(tiles.url, {
        attribution: tiles.attribution,
        maxZoom: 19,
      });
      layer.on("tileerror", () => setTilesFailed(true));
      layer.addTo(instance);

      if (pin) {
        const icon = L.divIcon({
          className: "pm-site-pin",
          html: '<span class="pm-site-pin-dot"></span>',
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        });
        const marker = L.marker([pin.lat, pin.lng], { icon, keyboard: false });
        if (pin.address) marker.bindPopup(pin.address);
        marker.addTo(instance);
      }

      if (interactive) {
        instance.on(
          "click",
          (event: { latlng: { lat: number; lng: number } }) => {
            onPinChangeRef.current?.(event.latlng.lat, event.latlng.lng);
          }
        );
      }

      requestAnimationFrame(() => {
        if (!cancelled) instance.invalidateSize();
      });
    })();

    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [
    showMap,
    centerLat,
    centerLng,
    zoom,
    pin?.address,
    pin?.lat,
    pin?.lng,
    interactive,
  ]);

  if (!showMap) {
    return (
      <div
        className={cn(
          "bg-muted/40 text-muted-foreground flex h-64 flex-col items-center justify-center gap-1 rounded-none border px-4 text-center text-sm",
          className
        )}
        data-testid="site-map-empty"
      >
        <p className="text-foreground font-medium">No site pin yet</p>
        <p className="text-xs">
          Add a site address in{" "}
          {settingsHref ? (
            <Link href={settingsHref} className="underline">
              Settings
            </Link>
          ) : (
            "Settings or New project"
          )}
          , then look it up to drop a pin.
        </p>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative h-64 overflow-hidden rounded-none border",
        className
      )}
      data-testid={
        pin?.source === "fallback"
          ? "site-map-fallback"
          : pin
            ? "site-map"
            : "site-map-empty"
      }
      data-site-source={pin?.source ?? "none"}
      data-site-lat={pin ? formatCoord(pin.lat) : undefined}
      data-site-lng={pin ? formatCoord(pin.lng) : undefined}
    >
      <div ref={el} className="h-full w-full" />
      <div className="bg-background/90 pointer-events-none absolute bottom-8 left-2 z-10 max-w-[80%] rounded-none px-2 py-1 text-xs shadow">
        {pin ? (
          <>
            <p className="font-medium">
              {pin.address ||
                `${formatCoord(pin.lat)}, ${formatCoord(pin.lng)}`}
            </p>
            <p className="text-muted-foreground">
              {formatCoord(pin.lat)}°, {formatCoord(pin.lng)}°
              {pin.source === "fallback" ? " · fallback pin" : ""}
            </p>
          </>
        ) : (
          <p className="text-muted-foreground">
            Click the map or look up an address to drop a pin
          </p>
        )}
      </div>
      {tilesFailed ? (
        <div
          className="bg-muted/90 absolute inset-0 flex flex-col items-center justify-center gap-1 px-4 text-center text-sm"
          data-testid="site-map-tile-fallback"
        >
          <p className="font-medium">{pin?.address || "Site pin"}</p>
          <p className="text-muted-foreground text-xs">
            {pin
              ? `${formatCoord(pin.lat)}°, ${formatCoord(pin.lng)}° · map tiles unavailable`
              : "Map tiles unavailable"}
          </p>
        </div>
      ) : null}
    </div>
  );
}
