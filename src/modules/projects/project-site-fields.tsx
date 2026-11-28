"use client";

import { useCallback, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  geocodeSiteAddressAction,
  reverseGeocodeSiteAction,
} from "@/modules/projects/actions";
import { SiteMap } from "@/modules/projects/site-map";
import {
  formatCoord,
  normalizeSiteInput,
  resolveSitePin,
} from "@/modules/projects/site-pin";

const fieldClass = "grid gap-2";
const inputClass = "rounded-none";

type Props = {
  defaultAddress?: string | null;
  defaultLat?: number | null;
  defaultLng?: number | null;
  disabled?: boolean;
  /** Hidden inputs so New project FormData includes the pin. */
  includeFormFields?: boolean;
};

export function ProjectSiteFields({
  defaultAddress = "",
  defaultLat = null,
  defaultLng = null,
  disabled,
  includeFormFields = true,
}: Props) {
  const [address, setAddress] = useState(defaultAddress ?? "");
  const [lat, setLat] = useState<string>(
    defaultLat == null ? "" : formatCoord(defaultLat)
  );
  const [lng, setLng] = useState<string>(
    defaultLng == null ? "" : formatCoord(defaultLng)
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const parsed = normalizeSiteInput({
    site_address: address,
    site_lat: lat,
    site_lng: lng,
  });
  const pin = parsed.ok
    ? resolveSitePin(parsed.value)
    : resolveSitePin({
        site_address: address,
        site_lat: null,
        site_lng: null,
      });

  const applyHit = (hit: {
    lat: number;
    lng: number;
    display_name?: string;
  }) => {
    setLat(formatCoord(hit.lat));
    setLng(formatCoord(hit.lng));
    if (hit.display_name && !address.trim()) setAddress(hit.display_name);
  };

  const lookup = () => {
    setError(null);
    if (!address.trim()) {
      setError("Enter a site address to look up.");
      return;
    }
    start(async () => {
      const res = await geocodeSiteAddressAction(address);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      applyHit(res.hit);
      if (res.hit.display_name) setAddress(res.hit.display_name);
    });
  };

  const onPinChange = useCallback((nextLat: number, nextLng: number) => {
    setLat(formatCoord(nextLat));
    setLng(formatCoord(nextLng));
    setError(null);
    start(async () => {
      const res = await reverseGeocodeSiteAction(nextLat, nextLng);
      if (res.ok && res.hit.display_name) setAddress(res.hit.display_name);
    });
  }, []);

  return (
    <section className="space-y-3" data-testid="project-site-fields">
      <div>
        <h3 className="text-sm font-semibold">Site location</h3>
        <p className="text-muted-foreground text-xs">
          Address plus latitude/longitude. Look up the address (OpenStreetMap)
          or click the map to drop the dashboard pin. No map API key required.
        </p>
      </div>
      {includeFormFields ? (
        <>
          <input type="hidden" name="site_address" value={address} />
          <input type="hidden" name="site_lat" value={lat} />
          <input type="hidden" name="site_lng" value={lng} />
        </>
      ) : null}
      <div className={fieldClass}>
        <Label htmlFor="site_address_visible">Site address</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="site_address_visible"
            value={address}
            disabled={disabled || pending}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Street, town, Trinidad and Tobago"
            maxLength={300}
            className={inputClass}
            data-testid="site-address"
          />
          <Button
            type="button"
            variant="outline"
            disabled={disabled || pending}
            onClick={lookup}
            data-testid="site-lookup"
          >
            {pending ? "Looking up…" : "Find on map"}
          </Button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className={fieldClass}>
          <Label htmlFor="site_lat_visible">Latitude</Label>
          <Input
            id="site_lat_visible"
            inputMode="decimal"
            value={lat}
            disabled={disabled || pending}
            onChange={(e) => setLat(e.target.value)}
            placeholder="e.g. 10.677"
            className={inputClass}
            data-testid="site-lat"
          />
        </div>
        <div className={fieldClass}>
          <Label htmlFor="site_lng_visible">Longitude</Label>
          <Input
            id="site_lng_visible"
            inputMode="decimal"
            value={lng}
            disabled={disabled || pending}
            onChange={(e) => setLng(e.target.value)}
            placeholder="e.g. -61.641"
            className={inputClass}
            data-testid="site-lng"
          />
        </div>
      </div>
      {error ? (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      ) : parsed.ok ? null : (
        <p className="text-destructive text-sm" role="alert">
          {parsed.error}
        </p>
      )}
      <SiteMap
        pin={pin?.source === "project" ? pin : null}
        interactive={!disabled}
        onPinChange={disabled ? undefined : onPinChange}
        className="h-52"
      />
    </section>
  );
}
