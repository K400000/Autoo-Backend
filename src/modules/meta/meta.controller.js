import {
  findAllHazardTypes,
  findAllProvinces,
  pingDatabase,
} from './meta.repository.js';

export async function getHealth(req, res) {
  await pingDatabase();
  res.json({ status: 'ok', database: 'ok' });
}

export async function getHazards(req, res) {
  const hazardTypes = await findAllHazardTypes();
  res.json({ hazardTypes });
}

export async function getProvinces(req, res) {
  const provinces = await findAllProvinces();
  res.json({ provinces });
}
