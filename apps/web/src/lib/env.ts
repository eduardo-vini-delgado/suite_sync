import { z } from 'zod';

// Declare aqui as variáveis `VITE_*`. Elas vão para o bundle: nunca segredos.
const envSchema = z.object({});

export const env = envSchema.parse(import.meta.env);
