import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CredentialTamperError, EncryptedFileStore } from '../src/credential-store.js';
import { createCredentialStore } from '../src/providers/baileys.js';
import { CONTACT_JID, key32, tmp } from './helpers.js';

describe('EncryptedFileStore (AES-256-GCM)', () => {
  it('ida e volta, inclusive Buffers via codec do Baileys', async () => {
    const dir = await tmp();
    const store = createCredentialStore(dir, key32());
    const value = { noiseKey: { public: Buffer.from([1, 2, 3]), private: Buffer.from([9, 8]) }, n: 42 };
    await store.set('creds', value);
    const back = await store.get<typeof value>('creds');
    expect(back).toEqual(value);
    expect(Buffer.isBuffer(back!.noiseKey.public)).toBe(true);
  });

  it('nada em claro no disco; nome do arquivo não revela o JID', async () => {
    const dir = await tmp();
    const store = new EncryptedFileStore(dir, key32());
    await store.set(`session-${CONTACT_JID}.0`, { secret: 'very-secret-session-material' });
    const [file] = await readdir(dir);
    expect(file).toMatch(/^[0-9a-f]{64}\.enc$/);
    const raw = (await readFile(join(dir, file!))).toString('latin1');
    expect(raw).not.toContain('very-secret');
    expect(raw).not.toContain('5511');
  });

  it('IV aleatório: gravar o mesmo valor duas vezes gera cifras diferentes', async () => {
    const dir = await tmp();
    const store = new EncryptedFileStore(dir, key32());
    await store.set('k', { a: 1 });
    const [f] = await readdir(dir);
    const one = await readFile(join(dir, f!));
    await store.set('k', { a: 1 });
    expect((await readFile(join(dir, f!))).equals(one)).toBe(false);
  });

  it('detecta adulteração de byte', async () => {
    const dir = await tmp();
    const store = new EncryptedFileStore(dir, key32());
    await store.set('creds', { a: 1 });
    const [f] = await readdir(dir);
    const blob = await readFile(join(dir, f!));
    blob[20] = blob[20]! ^ 0x01;
    await writeFile(join(dir, f!), blob);
    await expect(store.get('creds')).rejects.toBeInstanceOf(CredentialTamperError);
  });

  it('detecta troca de arquivos entre chaves (AAD = nome do arquivo)', async () => {
    const dir = await tmp();
    const store = new EncryptedFileStore(dir, key32());
    await store.set('a', { who: 'a' });
    await store.set('b', { who: 'b' });
    const files = await readdir(dir);
    await rename(join(dir, files[0]!), join(dir, 'tmp'));
    await rename(join(dir, files[1]!), join(dir, files[0]!));
    await rename(join(dir, 'tmp'), join(dir, files[1]!));
    await expect(store.get('a')).rejects.toBeInstanceOf(CredentialTamperError);
  });

  it('chave errada falha como adulteração (nunca devolve lixo)', async () => {
    const dir = await tmp();
    await new EncryptedFileStore(dir, key32()).set('creds', { a: 1 });
    await expect(new EncryptedFileStore(dir, Buffer.alloc(32, 1)).get('creds')).rejects.toBeInstanceOf(
      CredentialTamperError,
    );
  });

  it('wipe apaga tudo', async () => {
    const dir = await tmp();
    const store = new EncryptedFileStore(join(dir, 's'), key32());
    await store.set('creds', { a: 1 });
    await store.wipe();
    expect(await store.has('creds')).toBe(false);
    await store.set('creds', { a: 2 }); // recria o diretório depois do wipe
    expect(await store.get('creds')).toEqual({ a: 2 });
  });

  it.skipIf(process.platform === 'win32')('permissões restritas: diretório 0700, arquivos 0600', async () => {
    const dir = join(await tmp(), 'creds');
    const store = new EncryptedFileStore(dir, key32());
    await store.set('creds', { a: 1 });
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    const [f] = await readdir(dir);
    expect((await stat(join(dir, f!))).mode & 0o777).toBe(0o600);
  });

  it('recusa chave que não tem 32 bytes', () => {
    expect(() => new EncryptedFileStore('x', Buffer.alloc(16))).toThrow();
  });
});
