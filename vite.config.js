import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { createApi } from './server/api.js';

async function mountApi(server, env) {
  const {app, close} = await createApi(env);
  server.middlewares.use('/api', app);
  server.httpServer?.once('close', () => { void close(); });
}

export default defineConfig(({mode}) => {
  const env = {...loadEnv(mode, process.cwd(), ''), ...process.env};

  return {
    server: {
      fs: {
        deny: [
          '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
          '**/server/**', '**/api/**', '**/*.sqlite*',
        ],
      },
    },
    plugins: [react(), {
      name: 'handmade-marketplace-api',
      configureServer: server => mountApi(server, env),
      configurePreviewServer: server => mountApi(server, env),
    }],
  };
});
