import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { ZodValidationPipe } from './zod-validation.pipe.js';

const pipe = new ZodValidationPipe(
  z.object({ name: z.string().trim(), password: z.string().max(5) }),
);

describe('ZodValidationPipe', () => {
  it('retorna o dado transformado', () => {
    expect(pipe.transform({ name: '  ana ', password: 'abc' })).toEqual({
      name: 'ana',
      password: 'abc',
    });
  });

  it('lança BadRequestException sem devolver os valores recebidos', () => {
    let error: unknown;
    try {
      pipe.transform({ name: 'ana', password: 'segredo-enviado' });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(BadRequestException);
    const body = (error as BadRequestException).getResponse();
    expect(body).toEqual({
      message: 'Dados de entrada inválidos',
      errors: [{ path: 'password', message: expect.any(String) }],
    });
    expect(JSON.stringify(body)).not.toContain('segredo-enviado');
  });
});
