import { firstValueFrom } from 'rxjs';
import { PasswordService } from './password.service';

describe('PasswordService', () => {
  const service = new PasswordService();

  it('hashes so the stored value is not the password, and verifies it', async () => {
    const hash = await firstValueFrom(service.hashPassword('Secret#123'));
    expect(hash).not.toContain('Secret#123');
    expect(
      await firstValueFrom(service.validatePassword('Secret#123', hash)),
    ).toBe(true);
    expect(
      await firstValueFrom(service.validatePassword('secret#123', hash)),
    ).toBe(false);
  });

  it('still accepts passwords hashed by bcryptjs, which it replaced', async () => {
    const check = (password: string, hash: string) =>
      firstValueFrom(service.validatePassword(password, hash));
    const plain =
      '$2b$12$mb7BGvkSFiVKY3KRTbEv.eqU6Cgf/bDmtHqfv26EipcII6LYQVD9a';
    // Longer than the 72 bytes bcrypt looks at.
    const long = '$2b$04$XS1BQxBU6vFf.u7j6W5M6exdqbNksrrJWNHHSQ25d3ZFzLVSDc58i';
    expect(await check('Secret#123', plain)).toBe(true);
    expect(await check('Secret#124', plain)).toBe(false);
    expect(await check('नमस्ते '.repeat(6), long)).toBe(true);
  });
});
