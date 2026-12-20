import { z } from 'zod';

export const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(128),
});

export type LoginDto = z.infer<typeof loginSchema>;
