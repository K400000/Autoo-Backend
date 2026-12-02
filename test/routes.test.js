import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import app from '../src/app.js';

test('authenticated user routes reject requests without a token', async () => {
  const response = await request(app).get('/api/users/me');

  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'AUTH_REQUIRED');
});

test('weather routes validate coordinates before calling the external API', async () => {
  const response = await request(app).get('/api/weather/forecast');

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'VALIDATION_ERROR');
});

test('unconfigured password reset delivery fails explicitly', async () => {
  const response = await request(app)
    .post('/api/auth/password-reset/request')
    .send({ identifier: 'person@example.com' });

  assert.equal(response.status, 503);
  assert.equal(response.body.error.code, 'RESET_DELIVERY_UNAVAILABLE');
});
