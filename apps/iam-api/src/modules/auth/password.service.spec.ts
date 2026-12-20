import { Logger } from '@nestjs/common';
import { PasswordService } from './password.service.js';

const PARAMS = /^\$argon2id\$v=19\$m=65536,t=3,p=4\$/;

describe('PasswordService', () => {
  const service = new PasswordService();

  beforeAll(async () => {
    await service.onModuleInit();
  });

  it('gera hash argon2id com os parâmetros esperados', async () => {
    await expect(service.hash('senha')).resolves.toMatch(PARAMS);
  });

  it('verifica senha certa e errada', async () => {
    const hash = await service.hash('senha certa');

    await expect(service.verify(hash, 'senha certa')).resolves.toBe(true);
    await expect(service.verify(hash, 'senha errada')).resolves.toBe(false);
  });

  it('cria o dummyHash com os mesmos parâmetros', () => {
    expect(service.dummyHash).toMatch(PARAMS);
  });

  it('retorna false para hash malformado', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    await expect(service.verify('não é um hash', 'senha')).resolves.toBe(false);

    log.mockRestore();
  });
});
