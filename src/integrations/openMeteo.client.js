export async function fetchOpenMeteoWeather(lat, lng) {
  const baseUrl = process.env.OPEN_METEO_BASE_URL;
  if (!baseUrl) {
    throw new Error('OPEN_METEO_BASE_URL is missing');
  }

  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
    throw new Error('lat and lng must be valid numbers');
  }

  const url = new URL(baseUrl);
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lng));
  url.searchParams.set('current', 'temperature_2m,wind_speed_10m');
  url.searchParams.set('hourly', 'precipitation_probability');
  url.searchParams.set('forecast_days', '1');

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Open-Meteo request failed: ${response.status}`);
  }

  const result = await response.json();
  return {
    current: result.current,
    hourly: result.hourly,
  };
}

// Import to use: import { fetchOpenMeteoWeather } from './openMeteo.client.js';