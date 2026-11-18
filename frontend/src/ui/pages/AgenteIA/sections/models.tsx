'use client';

import { Boxes, CircleMinus, Layers, MessageSquare, PackageOpen } from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, QueryState } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { useAiStatus } from '@/features/agente/hooks/use-agente';
import { isMock } from '@/lib/env';
import { FictitiousNote } from './shared';

export function ModelsSection() {
  const status = useAiStatus();
  return (
    <SectionCard
      title="Modelos no Ollama"
      description="Modelos instalados no servidor e os que estão em uso"
      icon={Boxes}
    >
      <QueryState
        query={status}
        isEmpty={(d) => !d.models?.length}
        empty={
          <EmptyState
            icon={<PackageOpen className="size-5" aria-hidden="true" />}
            title="Nenhum modelo encontrado no Ollama"
            description="No servidor do Ollama, baixe os modelos definidos em OLLAMA_MODEL e OLLAMA_EMBED_MODEL com o comando “ollama pull <nome-do-modelo>”. Depois, use “Testar conexão” na Visão geral."
          />
        }
      >
        {(data) => (
          <div className="flex flex-col gap-3">
            <ul className="divide-y divide-border rounded-lg border border-border">
              {(data.models ?? []).map((name) => (
                <li
                  key={name}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                >
                  <span className="min-w-0 font-mono text-sm font-semibold break-all">{name}</span>
                  <span className="flex flex-wrap gap-2">
                    {name === data.model && (
                      <Pill tone="info" icon={MessageSquare}>
                        Modelo de conversa ativo
                      </Pill>
                    )}
                    {name === data.embed_model && (
                      <Pill tone="progress" icon={Layers}>
                        Embedding ativo
                      </Pill>
                    )}
                    {name !== data.model && name !== data.embed_model && (
                      <Pill tone="muted" icon={CircleMinus}>
                        Instalado, não usado
                      </Pill>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted-foreground">
              A troca de modelo é feita nas variáveis de ambiente do servidor, não nesta tela.
            </p>
            {isMock() && <FictitiousNote>Status fictício — modo demonstração</FictitiousNote>}
          </div>
        )}
      </QueryState>
    </SectionCard>
  );
}
