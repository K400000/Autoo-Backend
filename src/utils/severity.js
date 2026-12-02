const severityRank = Object.freeze({
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
});

const confidenceMultiplier = Object.freeze({
  high: 1.5,
  h: 1.5,
  nominal: 1,
  n: 1,
  low: 0.7,
  l: 0.7,
});

function severityFromSatelliteScore(score) {
  if (score < 1.5) return 'LOW';
  if (score < 3) return 'MEDIUM';
  if (score < 5) return 'HIGH';
  return 'CRITICAL';
}

export function severityFromVolunteerLevel(level) {
  if (!Number.isInteger(level) || level < 1 || level > 10) {
    throw new RangeError('Volunteer severity level must be an integer from 1 to 10');
  }

  if (level <= 3) return 'LOW';
  if (level <= 6) return 'MEDIUM';
  if (level <= 8) return 'HIGH';
  return 'CRITICAL';
}

export function calculateSatelliteSeverity({ frp, confidence, reportCount = 0 }) {
  if (!Number.isFinite(frp) || frp < 0) {
    throw new RangeError('FRP must be a non-negative number');
  }
  if (!Number.isInteger(reportCount) || reportCount < 0) {
    throw new RangeError('Report count must be a non-negative integer');
  }

  const normalizedConfidence = String(confidence ?? '').trim().toLowerCase();
  const multiplier = confidenceMultiplier[normalizedConfidence];
  if (multiplier === undefined) {
    throw new RangeError('Satellite confidence must be high, nominal, or low');
  }

  const score = (frp / 50) * multiplier + reportCount * 0.5;
  return {
    score,
    severity: severityFromSatelliteScore(score),
  };
}

export function combineSeverity(...severities) {
  const validSeverities = severities.filter((severity) => severity !== null && severity !== undefined);
  if (validSeverities.length === 0) {
    throw new Error('At least one severity is required');
  }
  if (validSeverities.some((severity) => severityRank[severity] === undefined)) {
    throw new RangeError('Unknown severity');
  }

  return validSeverities.reduce((highest, current) =>
    severityRank[current] > severityRank[highest] ? current : highest
  );
}