import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const IAM_API_URL = 'http://localhost:3001';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    // Mesma origem em dev: o navegador só fala com o Vite, e o cookie de
    // refresh (SameSite=Strict; Path=/auth) funciona sem CORS. Não reescrever o
    // caminho, senão o `Path` do cookie deixa de valer. A barra final reserva
    // `/auth/*` para a API: rotas da SPA não podem usar esse prefixo.
    proxy: {
      '/auth/': IAM_API_URL,
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
  },
});
