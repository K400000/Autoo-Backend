import assert from 'node:assert/strict';
import test from 'node:test';
import { authorize } from '../src/middlewares/authorize.js';
import { errorHandler } from '../src/middlewares/errorHandler.js';

test('authorize rejects users without an allowed role', () => {
  let receivedError;
  const middleware = authorize('ADMIN');

  middleware(
    { user: { id: 'user-id', role: 'USER' } },
    {},
    (error) => {
      receivedError = error;
    }
  );

  assert.equal(receivedError.statusCode, 403);
  assert.equal(receivedError.code, 'FORBIDDEN');
});

test('upload size errors return a safe 413 response', () => {
  const response = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    errorHandler(
      Object.assign(new Error('File exceeds the upload limit'), {
        name: 'MulterError',
        code: 'LIMIT_FILE_SIZE',
      }),
      { method: 'POST', path: '/uploads' },
      response,
      (error) => {
        throw error;
      }
    );
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(response.statusCode, 413);
  assert.deepEqual(response.body, {
    error: {
      code: 'LIMIT_FILE_SIZE',
      message: 'Uploaded file is invalid',
    },
  });
});
