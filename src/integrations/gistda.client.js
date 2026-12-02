function buildGistdaUrl(endpoint, params = {}) {
  const baseUrl = process.env.GISTDA_BASE_URL;
  const apiKey = process.env.GISTDA_API_KEY;

  if (!baseUrl || !apiKey) {
    throw new Error('GISTDA_BASE_URL and GISTDA_API_KEY are required');
  }

  const url = new URL(
    `${baseUrl.replace(/\/+$/, '')}/${endpoint.replace(/^\/+/, '')}`
  );
  url.searchParams.set('api_key', apiKey);

  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(name, String(value));
    }
  }

  return url;
}

async function getGistdaData(endpoint, params) {
  const response = await fetch(buildGistdaUrl(endpoint, params));

  if (!response.ok) {
    throw new Error(`GISTDA request failed: ${response.status}`);
  }

  return response.json();
}

export async function fetchGistdaViirs({ limit = 100, offset = 0 } = {}) {
  return getGistdaData('features/viirs/30days', {
    limit,
    offset,
    ct_tn: 'ราชอาณาจักรไทย',
  });
}

export async function fetchGistdaFloodFeatures({ limit = 100, offset = 0 } = {}) {
  return getGistdaData('features/flood/7days', { limit, offset });
}

export async function fetchGistdaFloodRecurrence({ lat, lon }) {
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) {
    throw new Error('lat and lon must be valid numbers');
  }

  return getGistdaData('gi-service/v1.1/disasters/flood-recurrence', {
    lat,
    lon,
  });
}

// Import to use:
// import { fetchGistdaViirs, fetchGistdaFloodFeatures, fetchGistdaFloodRecurrence } from './gistda.client.js';