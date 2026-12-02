import { createClient } from '@supabase/supabase-js';

let storageClient;

function getStorageClient() {
  if (storageClient) return storageClient;

  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY are required for Storage');
  }

  storageClient = createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
  return storageClient;
}

export async function uploadPrivateFile({ bucket, path, file, contentType }) {
  if (!bucket || !path || !Buffer.isBuffer(file) || !contentType) {
    throw new TypeError('bucket, path, file buffer, and contentType are required');
  }

  const { data, error } = await getStorageClient()
    .storage
    .from(bucket)
    .upload(path, file, { contentType, upsert: false });

  if (error) throw error;
  return data.path;
}

export async function createPrivateFileUrl({ bucket, path, expiresIn = 300 }) {
  if (!bucket || !path || !Number.isInteger(expiresIn) || expiresIn < 1) {
    throw new TypeError('bucket, path, and a positive expiresIn are required');
  }

  const { data, error } = await getStorageClient()
    .storage
    .from(bucket)
    .createSignedUrl(path, expiresIn);

  if (error) throw error;
  return data.signedUrl;
}

export async function removePrivateFiles(bucket, paths) {
  if (!bucket || !Array.isArray(paths)) {
    throw new TypeError('bucket and paths array are required');
  }
  if (paths.length === 0) {
    return [];
  }

  const { data, error } = await getStorageClient()
    .storage
    .from(bucket)
    .remove(paths);

  if (error) throw error;
  return data;
}