import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import pool from '../src/config/db.js';
import { verifyAgainstSatellite } from '../src/services/satelliteVerification.service.js';
import { calculateConfidenceScore } from '../src/utils/confidence.js';
import {
  toPointGeometry,
  validateThailandCoordinates,
} from '../src/utils/geo.js';
import {
  calculateSatelliteSeverity,
  combineSeverity,
  severityFromVolunteerLevel,
} from '../src/utils/severity.js';

after(async () => {
  await pool.end();
});

test('coordinates are validated and converted to longitude-first GeoJSON', () => {
  assert.deepEqual(toPointGeometry('13.7', '100.5'), {
    type: 'Point',
    coordinates: [100.5, 13.7],
  });
  assert.deepEqual(validateThailandCoordinates(13.7, 100.5), {
    latitude: 13.7,
    longitude: 100.5,
  });
  assert.throws(() => validateThailandCoordinates('', 100.5), /required/);
  assert.throws(() => validateThailandCoordinates(22, 100.5), /outside/);
});

test('confidence score follows the evidence, volunteer, and satellite weights', () => {
  assert.deepEqual(
    calculateConfidenceScore({
      evidenceImageCount: 3,
      volunteerCount: 3,
      isSatelliteVerified: false,
    }),
    {
      evidenceScore: 15,
      volunteerScore: 60,
      satelliteScore: 0,
      score: 75,
      status: 'VERIFIED',
    }
  );
  assert.equal(
    calculateConfidenceScore({
      evidenceImageCount: 0,
      volunteerCount: 1,
      isSatelliteVerified: true,
    }).score,
    120
  );
  assert.throws(
    () =>
      calculateConfidenceScore({
        evidenceImageCount: 0,
        volunteerCount: 0,
        isSatelliteVerified: 'true',
      }),
    /must be a boolean/
  );
});

test('severity rules map volunteer and satellite values to the documented levels', () => {
  assert.equal(severityFromVolunteerLevel(3), 'LOW');
  assert.equal(severityFromVolunteerLevel(4), 'MEDIUM');
  assert.equal(severityFromVolunteerLevel(7), 'HIGH');
  assert.equal(severityFromVolunteerLevel(9), 'CRITICAL');
  assert.deepEqual(
    calculateSatelliteSeverity({ frp: 50, confidence: 'high' }),
    { score: 1.5, severity: 'MEDIUM' }
  );
  assert.equal(combineSeverity('HIGH', 'LOW'), 'HIGH');
  assert.throws(
    () => calculateSatelliteSeverity({ frp: 50, confidence: 'unknown' }),
    /confidence/
  );
});

test('satellite matching uses meter distances, the configured time windows, and polygon area', async () => {
  process.env.FIRMS_WINDOW_HOURS = '24';
  process.env.VIIRS_WINDOW_HOURS = '24';
  process.env.FLOOD_WINDOW_DAYS = '3';
  let capturedQuery;
  const observation = {
    id: 'mock-observation',
    source: 'GISTDA',
    distance_m: 0,
    area_m2: 125000,
  };
  pool.query = async (sql, values) => {
    capturedQuery = { sql, values };
    return { rows: [observation], rowCount: 1 };
  };

  const result = await verifyAgainstSatellite({
    hazardTypeCode: 'FLOOD',
    lat: 13.7,
    lng: 100.5,
  });

  assert.equal(result.isSatelliteVerified, true);
  assert.equal(result.satelliteScore, 100);
  assert.equal(result.observation, observation);
  assert.deepEqual(capturedQuery.values, [
    'FLOOD',
    100.5,
    13.7,
    24,
    24,
    3,
    1000,
    500,
  ]);
  assert.match(capturedQuery.sql, /ST_DWithin/);
  assert.match(capturedQuery.sql, /ST_Covers/);
  assert.match(capturedQuery.sql, /ST_Area\(observation\.geom::geography\)/);
});

test('satellite matching rejects unsupported hazards and out-of-bounds coordinates', async () => {
  const originalQuery = pool.query;
  pool.query = async () => {
    throw new Error('Database should not be queried for invalid input');
  };

  await assert.rejects(
    () =>
      verifyAgainstSatellite({
        hazardTypeCode: 'EARTHQUAKE',
        lat: 13.7,
        lng: 100.5,
      }),
    /only WILDFIRE and FLOOD/
  );
  await assert.rejects(
    () =>
      verifyAgainstSatellite({
        hazardTypeCode: 'FLOOD',
        lat: 13.7,
        lng: 110,
      }),
    /outside/
  );
  pool.query = originalQuery;
});
