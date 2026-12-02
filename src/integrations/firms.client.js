import { parse } from 'csv-parse/sync';

export async function fetchFirmsHotspots({
  area = '97,5,106,21',
  days = 1,
  source = 'VIIRS_SNPP_NRT',
} = {}) {
  const mapKey = process.env.NASA_FIRMS_MAP_KEY;
  if (!mapKey) {
    throw new Error('NASA_FIRMS_MAP_KEY is missing');
  }

  if (!Number.isInteger(days) || days < 1 || days > 5) {
    throw new Error('FIRMS day range must be between 1 and 5');
  }

  const url =
    `https://firms.modaps.eosdis.nasa.gov/api/area/csv/` +
    `${encodeURIComponent(mapKey)}/${source}/${area}/${days}`;
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`NASA FIRMS request failed: ${response.status}`);
  }

  const csv = await response.text();
  return parse(csv, {
    columns: true,
    skip_empty_lines: true,
  });
}

// Import to use: import { fetchFirmsHotspots } from './firms.client.js';