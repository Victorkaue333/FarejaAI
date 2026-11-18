import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const FORMAT_VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class CredentialTamperError extends Error {
  constructor() {
    super('encrypted record failed authentication (tampered, swapped or wrong key)');
  }
}

export interface JsonCodec {
  replacer?: (this: unknown, key: string, value: unknown) => unknown;
  reviver?: (this: unknown, key: string, value: unknown) => unknown;
}

/**
 * Armazenamento chave→JSON cifrado em repouso (AES-256-GCM).
 * - Nome do arquivo = sha256(chave): nomes de chave do Baileys contêm JIDs (números de telefone).
 * - AAD = nome do arquivo: trocar o conteúdo de um arquivo por outro falha na autenticação.
 * - IV aleatório por gravação; escrita atômica (tmp + rename); diretório 0700 e arquivos 0600.
 * Usado para credenciais da sessão e para o outbox de eventos.
 */
export class EncryptedFileStore {
  private ready: Promise<void> | null = null;
  private chains = new Map<string, Promise<void>>();

  constructor(
    private readonly dir: string,
    private readonly key: Buffer,
    private readonly codec: JsonCodec = {},
  ) {
    if (key.length !== 32) throw new Error('encryption key must be 32 bytes');
  }

  private ensureDir(): Promise<void> {
    this.ready ??= mkdir(this.dir, { recursive: true, mode: 0o700 }).then(() => undefined);
    return this.ready;
  }

  private fileName(name: string): string {
    return `${createHash('sha256').update(name).digest('hex')}.enc`;
  }

  private encrypt(file: string, plaintext: Buffer): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(file));
    const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([Buffer.from([FORMAT_VERSION]), iv, cipher.getAuthTag(), ct]);
  }

  private decrypt(file: string, blob: Buffer): Buffer {
    if (blob.length < 1 + IV_BYTES + TAG_BYTES || blob[0] !== FORMAT_VERSION) throw new CredentialTamperError();
    const iv = blob.subarray(1, 1 + IV_BYTES);
    const tag = blob.subarray(1 + IV_BYTES, 1 + IV_BYTES + TAG_BYTES);
    const ct = blob.subarray(1 + IV_BYTES + TAG_BYTES);
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAAD(Buffer.from(file));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]);
    } catch {
      throw new CredentialTamperError();
    }
  }

  async get<T = unknown>(name: string): Promise<T | null> {
    const file = this.fileName(name);
    let blob: Buffer;
    try {
      blob = await readFile(join(this.dir, file));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
    return JSON.parse(this.decrypt(file, blob).toString('utf8'), this.codec.reviver) as T;
  }

  // Escritas do mesmo nome em série, na ordem das chamadas (o Baileys grava creds em rajada).
  private serial(file: string, op: () => Promise<void>): Promise<void> {
    const next = (this.chains.get(file) ?? Promise.resolve()).then(op, op);
    this.chains.set(file, next);
    next.then(
      () => this.chains.get(file) === next && this.chains.delete(file),
      () => this.chains.get(file) === next && this.chains.delete(file),
    );
    return next;
  }

  set(name: string, value: unknown): Promise<void> {
    const file = this.fileName(name);
    // Serializa já: vale o instantâneo do momento da chamada, não o da escrita.
    const blob = this.encrypt(file, Buffer.from(JSON.stringify(value, this.codec.replacer), 'utf8'));
    return this.serial(file, async () => {
      await this.ensureDir();
      const tmp = join(this.dir, `${file}.${randomBytes(6).toString('hex')}.tmp`);
      await writeFile(tmp, blob, { mode: 0o600 });
      await rename(tmp, join(this.dir, file));
    });
  }

  delete(name: string): Promise<void> {
    const file = this.fileName(name);
    return this.serial(file, () => rm(join(this.dir, file), { force: true }));
  }

  async has(name: string): Promise<boolean> {
    return (await this.get(name)) !== null;
  }

  /**
   * Todos os registros (usado pelo outbox na recuperação após reinício). Registros ilegíveis
   * (chave trocada, adulteração) são contados e deixados no disco para análise, sem abortar.
   */
  async values<T = unknown>(): Promise<{ values: T[]; unreadable: number }> {
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { values: [], unreadable: 0 };
      throw err;
    }
    const values: T[] = [];
    let unreadable = 0;
    for (const file of files.filter((f) => f.endsWith('.enc'))) {
      const blob = await readFile(join(this.dir, file));
      try {
        values.push(JSON.parse(this.decrypt(file, blob).toString('utf8'), this.codec.reviver) as T);
      } catch {
        unreadable++;
      }
    }
    return { values, unreadable };
  }

  /** Apaga tudo (ação autorizada de wipe). */
  async wipe(): Promise<void> {
    await Promise.allSettled([...this.chains.values()]); // escrita em voo não recria o diretório depois
    await rm(this.dir, { recursive: true, force: true });
    this.ready = null;
  }
}
