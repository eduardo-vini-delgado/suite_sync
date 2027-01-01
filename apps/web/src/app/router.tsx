import { createBrowserRouter } from 'react-router';

// Placeholder. As páginas entram por rota com `lazy`, a partir de
// `@/features/<dominio>/pages/`. Não usar o prefixo `/auth` (é da API).
export const router = createBrowserRouter([
  {
    path: '/',
    element: (
      <main className="grid min-h-screen place-items-center">
        <h1 className="text-2xl font-semibold">Suite Sync</h1>
      </main>
    ),
  },
]);
