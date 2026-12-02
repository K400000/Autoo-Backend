import { findRecentSatelliteMatch } from '../repositories/satelliteObservation.repository.js';
import { validateThailandCoordinates } from '../utils/geo.js';

export async function verifyAgainstSatellite({
  hazardTypeCode,
  lat,
  lng,
}) {
  const coordinates = validateThailandCoordinates(lat, lng);
  const observation = await findRecentSatelliteMatch({
    hazardTypeCode,
    lat: coordinates.latitude,
    lng: coordinates.longitude,
  });

  return {
    isSatelliteVerified: observation !== null,
    satelliteScore: observation ? 100 : 0,
    observation,
  };
}
