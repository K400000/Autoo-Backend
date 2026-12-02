import cache from '../../config/cache.js';
import {
  fetchOpenMeteoWeather,
} from '../../integrations/openMeteo.client.js';
import {
  fetchGistdaFloodRecurrence,
} from '../../integrations/gistda.client.js';
import { validateThailandCoordinates } from '../../utils/geo.js';

function coordinateCacheKey(prefix, lat, lng) {
  return `${prefix}:${lat.toFixed(3)}:${lng.toFixed(3)}`;
}

export async function getWeatherForecast(lat, lng) {
  const { latitude, longitude } = validateThailandCoordinates(lat, lng);
  const key = coordinateCacheKey('weather', latitude, longitude);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const forecast = await fetchOpenMeteoWeather(latitude, longitude);
  cache.set(key, forecast, 600);
  return forecast;
}

export async function getFloodRecurrence(lat, lng) {
  const { latitude, longitude } = validateThailandCoordinates(lat, lng);
  const key = coordinateCacheKey('flood-recurrence', latitude, longitude);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const recurrence = await fetchGistdaFloodRecurrence({
    lat: latitude,
    lon: longitude,
  });
  cache.set(key, recurrence, 60 * 60);
  return recurrence;
}
