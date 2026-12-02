import cron from 'node-cron';
import { createHash } from 'node:crypto';
import { fetchFirmsHotspots } from '../integrations/firms.client.js';
import {
  fetchGistdaFloodFeatures,
  fetchGistdaViirs,
} from '../integrations/gistda.client.js';
import {
  deleteSatelliteObservationsOlderThan,
  insertSatelliteObservations,
} from '../repositories/satelliteObservation.repository.js';

const thailandBounds = {
  minLatitude: 5,
  maxLatitude: 21,
  minLongitude: 97,
  maxLongitude: 106,
};
const maxGistdaPages = 100;
const activeJobs = new Set();

function getPositiveIntegerEnv(name, defaultValue) {
  const rawValue = process.env[name];
  if (rawValue === undefined || rawValue.trim() === '') {
    return defaultValue;
  }

  const value = Number(rawValue);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`);
  }

  return value;
}

function isWithinThailandBounds(latitude, longitude) {
  return (
    latitude >= thailandBounds.minLatitude &&
    latitude <= thailandBounds.maxLatitude &&
    longitude >= thailandBounds.minLongitude &&
    longitude <= thailandBounds.maxLongitude
  );
}

function parseFirmsObservedAt(row) {
  if (!row.acq_date || row.acq_time === undefined) {
    return null;
  }

  const time = String(row.acq_time).padStart(4, '0');
  if (!/^\d{4}$/.test(time)) {
    return null;
  }

  const value = `${row.acq_date}T${time.slice(0, 2)}:${time.slice(2)}:00Z`;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toNumberOrNull(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function mapFirmsRows(rows) {
  return rows.flatMap((row) => {
    const latitude = toNumberOrNull(row.latitude);
    const longitude = toNumberOrNull(row.longitude);
    const observedAt = parseFirmsObservedAt(row);

    if (
      latitude === null ||
      longitude === null ||
      !isWithinThailandBounds(latitude, longitude) ||
      !observedAt
    ) {
      return [];
    }

    return [{
      source: 'NASA_FIRMS',
      hazardTypeCode: 'WILDFIRE',
      externalId: [
        row.latitude,
        row.longitude,
        row.acq_date,
        String(row.acq_time).padStart(4, '0'),
        row.satellite || '',
      ].join('|'),
      geometry: {
        type: 'Point',
        coordinates: [longitude, latitude],
      },
      observedAt,
      frp: toNumberOrNull(row.frp),
      confidence:
        row.confidence === undefined ||
        row.confidence === null ||
        row.confidence === ''
          ? null
          : String(row.confidence),
      raw: row,
    }];
  });
}

function getGistdaFeatures(response) {
  if (Array.isArray(response)) {
    return response;
  }
  if (Array.isArray(response?.features)) {
    return response.features;
  }
  if (Array.isArray(response?.data)) {
    return response.data;
  }
  if (Array.isArray(response?.data?.features)) {
    return response.data.features;
  }

  throw new Error('GISTDA response does not contain a feature list');
}

function parseGistdaObservedAt(properties) {
  const directTimestamp =
    properties.observed_at ??
    properties.acq_datetime ??
    properties.acq_date_time ??
    properties.datetime ??
    properties.timestamp ??
    properties.date_time ??
    properties.detection_date ??
    properties.date;

  let date;
  if (directTimestamp !== undefined && directTimestamp !== null) {
    date = new Date(directTimestamp);
  } else if (properties.acq_date) {
    const time = String(properties.acq_time ?? '0000').padStart(4, '0');
    if (!/^\d{4}$/.test(time)) {
      return null;
    }
    date = new Date(
      `${properties.acq_date}T${time.slice(0, 2)}:${time.slice(2)}:00Z`
    );
  } else {
    return null;
  }

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function mapGistdaFeature(feature, hazardTypeCode, maxAgeHours) {
  const properties = feature?.properties || {};
  const geometry = feature?.geometry;
  const observedAt = parseGistdaObservedAt(properties);
  const expectedGeometryTypes =
    hazardTypeCode === 'WILDFIRE'
      ? ['Point']
      : ['Polygon', 'MultiPolygon'];

  if (
    !expectedGeometryTypes.includes(geometry?.type) ||
    !Array.isArray(geometry.coordinates) ||
    geometry.coordinates.length === 0 ||
    !observedAt
  ) {
    return null;
  }

  const observedTime = new Date(observedAt).getTime();
  const ageInHours = (Date.now() - observedTime) / (60 * 60 * 1000);
  if (ageInHours > maxAgeHours || ageInHours < -1) {
    return null;
  }

  const providerId =
    feature.id ??
    properties.id ??
    properties.objectid ??
    properties.object_id ??
    properties.fid;
  const externalId =
    providerId === undefined || providerId === null
      ? createHash('sha256').update(JSON.stringify(feature)).digest('hex')
      : String(providerId);

  return {
    source: 'GISTDA',
    hazardTypeCode,
    externalId: `${hazardTypeCode}|${externalId}`,
    geometry,
    observedAt,
    frp: toNumberOrNull(properties.frp),
    confidence:
      properties.confidence === undefined ||
      properties.confidence === null ||
      properties.confidence === ''
        ? null
        : String(properties.confidence),
    raw: feature,
  };
}

async function syncGistdaPages(fetchPage, hazardTypeCode, maxAgeHours) {
  const pageSize = getPositiveIntegerEnv('GISTDA_PAGE_LIMIT', 100);

  let offset = 0;
  let pageCount = 0;
  let insertedCount = 0;

  while (pageCount < maxGistdaPages) {
    const response = await fetchPage({ limit: pageSize, offset });
    const features = getGistdaFeatures(response);
    const observations = features
      .map((feature) => mapGistdaFeature(feature, hazardTypeCode, maxAgeHours))
      .filter(Boolean);

    if (features.length > observations.length) {
      console.warn(
        `GISTDA ${hazardTypeCode} skipped ${features.length - observations.length} stale or malformed features`
      );
    }

    insertedCount += await insertSatelliteObservations(observations);
    pageCount += 1;

    if (features.length < pageSize) {
      return insertedCount;
    }

    offset += features.length;
  }

  throw new Error(`GISTDA pagination exceeded ${maxGistdaPages} pages`);
}

export async function syncFirmsObservations() {
  const rows = await fetchFirmsHotspots({ days: 1 });
  const observations = mapFirmsRows(rows);
  const insertedCount = await insertSatelliteObservations(observations);
  if (rows.length > observations.length) {
    console.warn(
      `NASA FIRMS skipped ${rows.length - observations.length} rows with invalid or out-of-bounds data`
    );
  }
  console.info(`NASA FIRMS sync inserted ${insertedCount} observations`);
  return insertedCount;
}

export async function syncGistdaObservations() {
  const viirsHours = getPositiveIntegerEnv('GISTDA_VIIRS_IMPORT_HOURS', 48);
  const viirsCount = await syncGistdaPages(
    fetchGistdaViirs,
    'WILDFIRE',
    viirsHours
  );
  const floodCount = await syncGistdaPages(
    fetchGistdaFloodFeatures,
    'FLOOD',
    7 * 24
  );

  console.info(
    `GISTDA sync inserted ${viirsCount} VIIRS and ${floodCount} flood observations`
  );
  return viirsCount + floodCount;
}

export async function cleanSatelliteObservations() {
  const retentionDays = getPositiveIntegerEnv('SATELLITE_RETENTION_DAYS', 30);
  const deletedCount =
    await deleteSatelliteObservationsOlderThan(retentionDays);
  console.info(`Satellite cleanup deleted ${deletedCount} old observations`);
  return deletedCount;
}

function runJob(name, job) {
  if (activeJobs.has(name)) {
    console.warn(`${name} skipped because the previous run is still active`);
    return;
  }

  activeJobs.add(name);
  Promise.resolve()
    .then(job)
    .catch((error) => {
      console.error(`${name} failed: ${error.message}`);
    })
    .finally(() => activeJobs.delete(name));
}

export function startSatelliteSyncJobs() {
  const tasks = [
    cron.schedule('*/30 * * * *', () =>
      runJob('NASA FIRMS sync', syncFirmsObservations)
    ),
    cron.schedule('0 * * * *', () =>
      runJob('GISTDA sync', syncGistdaObservations)
    ),
    cron.schedule('15 1 * * *', () =>
      runJob('Satellite cleanup', cleanSatelliteObservations)
    ),
  ];

  runJob('NASA FIRMS sync', syncFirmsObservations);
  runJob('GISTDA sync', syncGistdaObservations);
  runJob('Satellite cleanup', cleanSatelliteObservations);

  return tasks;
}
