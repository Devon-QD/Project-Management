/** Open-Meteo (no key) snapshot for a site pin. Stored on the diary, not live-fetched in reports. */

export type WeatherSnapshot = {
  weather: string;
  temperature_c: number | null;
  wind_kmh: number | null;
  source: "open-meteo";
};

const WMO: Record<number, string> = {
  0: "Clear",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Drizzle",
  55: "Dense drizzle",
  56: "Freezing drizzle",
  57: "Freezing drizzle",
  61: "Slight rain",
  63: "Rain",
  65: "Heavy rain",
  66: "Freezing rain",
  67: "Freezing rain",
  71: "Slight snow",
  73: "Snow",
  75: "Heavy snow",
  77: "Snow grains",
  80: "Slight showers",
  81: "Showers",
  82: "Heavy showers",
  85: "Snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with hail",
  99: "Thunderstorm with hail",
};

export function weatherLabel(code: number | null | undefined): string {
  if (code == null || Number.isNaN(code)) return "Not recorded";
  return WMO[code] ?? `Weather code ${code}`;
}

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function fetchSiteWeather(input: {
  lat: number;
  lng: number;
  date: string;
}): Promise<WeatherSnapshot | null> {
  const date = input.date.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const params = new URLSearchParams({
    latitude: String(input.lat),
    longitude: String(input.lng),
    daily: "weather_code,temperature_2m_max,wind_speed_10m_max",
    start_date: date,
    end_date: date,
    timezone: "America/Port_of_Spain",
    wind_speed_unit: "kmh",
  });
  const urls = [
    `https://api.open-meteo.com/v1/forecast?${params}`,
    `https://archive-api.open-meteo.com/v1/archive?${params}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) continue;
      const body = (await res.json()) as {
        daily?: {
          weather_code?: unknown[];
          temperature_2m_max?: unknown[];
          wind_speed_10m_max?: unknown[];
        };
      };
      const daily = body.daily;
      if (!daily) continue;
      const code = num(daily.weather_code?.[0]);
      return {
        weather: weatherLabel(code),
        temperature_c: num(daily.temperature_2m_max?.[0]),
        wind_kmh: num(daily.wind_speed_10m_max?.[0]),
        source: "open-meteo",
      };
    } catch {
      continue;
    }
  }
  return null;
}
