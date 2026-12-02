import {
  getFloodRecurrence,
  getWeatherForecast,
} from './weather.service.js';

export async function getForecast(req, res) {
  const { lat, lng } = req.validated.query;
  const forecast = await getWeatherForecast(lat, lng);
  res.json({ forecast });
}

export async function getFloodHistory(req, res) {
  const { lat, lng } = req.validated.query;
  const floodRecurrence = await getFloodRecurrence(lat, lng);
  res.json({ floodRecurrence });
}
