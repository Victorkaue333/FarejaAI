// Gera JSON Schema (2020-12) a partir dos schemas zod em contracts/ (rodar depois de `pnpm build`).
// Saída em contracts/json/, para o Tech Lead copiar para docs/contracts/ quando aprovar.
import { mkdir, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import * as c from '../dist/contracts/index.js';

const out = new URL('../contracts/json/', import.meta.url);
await mkdir(out, { recursive: true });
const targets = {
  WhatsAppGatewayEvent: c.GatewayEvent,
  WhatsAppSendTextCommand: c.SendTextCommand,
  WhatsAppSendAccepted: c.SendAccepted,
  WhatsAppSendOutcomeResponse: c.SendOutcomeResponse,
  WhatsAppVerifyAuthorizationRequest: c.VerifyAuthorizationRequest,
  WhatsAppVerifyAuthorizationResponse: c.VerifyAuthorizationResponse,
};
for (const [name, schema] of Object.entries(targets)) {
  const json = { $id: `https://fareja.ai/contracts/v1/${name}.schema.json`, title: name, ...z.toJSONSchema(schema) };
  await writeFile(new URL(`${name}.schema.json`, out), `${JSON.stringify(json, null, 2)}\n`);
  console.log(`contracts/json/${name}.schema.json`);
}
