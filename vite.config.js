import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createApi } from './server/api.js';

function mountApi(server) {
  const {app, close} = createApi();
  server.middlewares.use('/api', app);
  server.httpServer?.once('close', close);
}

export default defineConfig({
  server: {
    fs: {
      deny: [
        '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
        '**/server/**', '**/*.sqlite*',
      ],
    },
  },
  plugins: [react(), {
    name: 'handmade-local-api',
    configureServer: mountApi,
    configurePreviewServer: mountApi,
  }],
});
