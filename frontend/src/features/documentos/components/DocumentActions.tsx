'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSignature,
  FolderOpen,
  Send,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api/errors';
import {
  createContract,
  type DocumentItem,
  downloadPdf,
  getProposal,
  pdfPath,
  setProposalStatus,
} from '../api/documentos';
import { useRefreshDocs } from '../hooks/use-documentos';

/** Ações de um documento (gaveta do lead e página Documentos). Papel decidido no backend. */
export function DocumentActions({
  item,
  onOpenContract,
  hasContract = false,
}: {
  item: DocumentItem;
  onOpenContract: (id: string) => void;
  /** A proposta já tem contrato não cancelado: não oferece gerar outro. */
  hasContract?: boolean;
}) {
  const refresh = useRefreshDocs();
  const [copied, setCopied] = useState(false);
  const after = { onSuccess: () => void refresh() };
  const status = useMutation({
    mutationFn: (to: 'SENT' | 'ACCEPTED' | 'REJECTED') => setProposalStatus(item.id, to),
    ...after,
  });
  const contract = useMutation({
    mutationFn: () => createContract(item.id),
    onSuccess: (c) => {
      void refresh();
      onOpenContract(c.id);
    },
  });
  const download = useMutation({
    mutationFn: () =>
      item.kind === 'proposal'
        ? downloadPdf(pdfPath.proposal(item.id), `${item.number ?? 'proposta'}.pdf`)
        : downloadPdf(
            pdfPath.contract(item.id, item.version || undefined),
            `${item.number}${item.version ? `-v${item.version}` : '-rascunho'}.pdf`,
          ),
  });
  const copy = useMutation({
    mutationFn: async () => {
      const p = await getProposal(item.id);
      await navigator.clipboard.writeText(p.whatsapp_message ?? '');
      setCopied(true);
    },
  });
  const err = [status, contract, download, copy].find((m) => m.isError)?.error;
  const label = item.number ?? item.title;

  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap gap-1">
        {(item.kind === 'contract' || item.number) && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => download.mutate()}
            aria-label={`Baixar PDF ${label}`}
          >
            <Download aria-hidden="true" /> PDF
          </Button>
        )}
        {item.kind === 'proposal' && item.number && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => copy.mutate()}
            aria-label={`Copiar mensagem para WhatsApp ${label}`}
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} WhatsApp
          </Button>
        )}
        {item.kind === 'proposal' && item.status === 'DRAFT' && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => status.mutate('SENT')}
            aria-label={`Marcar ${label} como enviada`}
          >
            <Send aria-hidden="true" /> Enviada
          </Button>
        )}
        {item.kind === 'proposal' && item.status === 'SENT' && (
          <>
            <Button
              size="xs"
              variant="outline"
              onClick={() => status.mutate('ACCEPTED')}
              aria-label={`Marcar ${label} como aceita`}
            >
              <CheckCircle2 aria-hidden="true" /> Aceita
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => status.mutate('REJECTED')}
              aria-label={`Marcar ${label} como recusada`}
            >
              <XCircle aria-hidden="true" /> Recusada
            </Button>
          </>
        )}
        {item.kind === 'proposal' && item.status === 'ACCEPTED' && !hasContract && (
          <Button size="xs" onClick={() => contract.mutate()} disabled={contract.isPending}>
            <FileSignature aria-hidden="true" /> Gerar contrato
          </Button>
        )}
        {item.kind === 'contract' && (
          <Button
            size="xs"
            onClick={() => onOpenContract(item.id)}
            aria-label={`Abrir contrato ${label}`}
          >
            <FolderOpen aria-hidden="true" /> Abrir
          </Button>
        )}
      </div>
      {(err || copied) && (
        <p role="status" aria-live="polite" className={err ? 'text-xs text-danger' : 'text-xs'}>
          {err ? describeError(err) : 'Mensagem copiada.'}
        </p>
      )}
    </div>
  );
}
