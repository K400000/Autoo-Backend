export const THAILAND_COORDINATE_BOUNDS = Object.freeze({
  minLatitude: 5,
  maxLatitude: 21,
  minLongitude: 97,
  maxLongitude: 106,
});

export function validateThailandCoordinates(lat, lng) {
  if (
    (typeof lat === 'string' && lat.trim() === '') ||
    (typeof lng === 'string' && lng.trim() === '')
  ) {
    throw new TypeError('Latitude and longitude are required');
  }

  const latitude = Number(lat);
  const longitude = Number(lng);

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new TypeError('Latitude and longitude must be valid numbers');
  }

  const bounds = THAILAND_COORDINATE_BOUNDS;
  if (
    latitude < bounds.minLatitude ||
    latitude > bounds.maxLatitude ||
    longitude < bounds.minLongitude ||
    longitude > bounds.maxLongitude
  ) {
    throw new RangeError('Coordinates are outside the configured Thailand bounds');
  }

  return { latitude, longitude };
}

export function toPointGeometry(lat, lng) {
  const { latitude, longitude } = validateThailandCoordinates(lat, lng);
  return {
    type: 'Point',
    coordinates: [longitude, latitude],
  };
}