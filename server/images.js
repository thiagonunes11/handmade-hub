import { createClient } from '@supabase/supabase-js';

const imageExtensions = {webp: 'webp', jpeg: 'jpg', png: 'png'};
const maxImageBytes = 1_250_000;

function prepareUpload(image) {
  const [, type, encoded] = /^data:image\/(webp|jpeg|png);base64,(.+)$/.exec(image);
  const bytes = Buffer.from(encoded, 'base64');
  const valid = type === 'webp'
    ? bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
    : type === 'jpeg'
      ? bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
      : bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (!valid) throw new Error('invalid_listing');
  return {type, bytes};
}

export async function openImageStorage(mode, env, {bucket: bucketName, maxBytes = maxImageBytes} = {}) {
  if (mode === 'sqlite') {
    return {write: async (id, image) => ({image}), resolve: item => item};
  }
  const bucketId = bucketName || env.SUPABASE_STORAGE_BUCKET || 'listing-photos';
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: {persistSession: false, autoRefreshToken: false},
  });
  const storage = client.storage;
  let bucket = await storage.getBucket(bucketId);
  if (bucket.error && Number(bucket.error.statusCode ?? bucket.error.status) === 404) {
    await storage.createBucket(bucketId, {
      public: true,
      allowedMimeTypes: Object.keys(imageExtensions).map(type => 'image/' + type),
      fileSizeLimit: maxBytes,
    });
    bucket = await storage.getBucket(bucketId);
  }
  if (bucket.error || !bucket.data?.public) {
    throw new Error('Não foi possível acessar o bucket público de fotos do Supabase: ' + bucketId);
  }

  const files = storage.from(bucketId);
  return {
    async write(id, image) {
      const {type, bytes} = prepareUpload(image);
      if (bytes.length > maxBytes) throw new Error('image_too_large');
      const path = id + '.' + imageExtensions[type];
      const {error} = await files.upload(path, bytes, {
        contentType: 'image/' + type,
        cacheControl: '86400',
      });
      if (error) throw new Error('photo_upload_failed');
      return {imageKey: path};
    },
    async remove(imageKey) {
      if (!imageKey) return;
      // Storage reports failures in `error` instead of throwing.
      const {error} = await files.remove([imageKey]);
      if (error) throw new Error(error.message || 'photo_remove_failed');
    },
    resolve(item) {
      const {imageKey, ...listing} = item;
      if (imageKey) listing.image = files.getPublicUrl(imageKey).data.publicUrl;
      return listing;
    },
  };
}
