function assertNonNegativeInteger(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
}

export function calculateConfidenceScore({
  evidenceImageCount,
  volunteerCount,
  isSatelliteVerified,
}) {
  assertNonNegativeInteger(evidenceImageCount, 'evidenceImageCount');
  assertNonNegativeInteger(volunteerCount, 'volunteerCount');
  if (typeof isSatelliteVerified !== 'boolean') {
    throw new TypeError('isSatelliteVerified must be a boolean');
  }

  const evidenceScore = evidenceImageCount >= 3 ? 15 : 0;
  const volunteerScore = volunteerCount * 20;
  const satelliteScore = isSatelliteVerified ? 100 : 0;
  const score = evidenceScore + volunteerScore + satelliteScore;

  return {
    evidenceScore,
    volunteerScore,
    satelliteScore,
    score,
    status: score >= 70 ? 'VERIFIED' : 'PENDING',
  };
}