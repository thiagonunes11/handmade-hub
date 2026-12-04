import express from 'express';
import { createApi } from '../server/api.js';

const app = express();
app.disable('x-powered-by');

let api;
app.use('/api', async (request, response, next) => {
  let marketplace;
  try {
    api ??= createApi({...process.env, HANDMADE_BACKEND: 'supabase', HANDMADE_TRUST_PROXY: '1'});
    marketplace = await api;
  } catch (error) {
    api = undefined;
    console.error('Handmade Hub: falha ao iniciar a API.', error.code || error.name);
    return response.status(503).set('Cache-Control', 'no-store').json({error: 'service_unavailable'});
  }
  return marketplace.app(request, response, next);
});

export default function handler(request, response) {
  return app(request, response);
}
