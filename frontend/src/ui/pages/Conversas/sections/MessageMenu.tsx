'use client';

import { useState } from 'react';
import { ChevronDown, Trash2 } from 'lucide-react';
import { ActionIcon } from '@/components/app/loading';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useHideMessage } from '@/features/conversas/hooks/use-conversas';
import { describeError } from '@/lib/api/errors';

/** Envio sem confirmação, rascunho e fila não somem da tela (a revisão destrava a conversa); o backend também recusa. */
export const canHideMessage = (status: string | undefined) =>
  !status || !['OUTCOME_UNKNOWN', 'DRAFT', 'QUEUED'].includes(status);

/**
 * Menu do balão (FR-MSG-005): "Apagar para mim" esconde a mensagem só desta pessoa, no Fareja.
 * O contato continua vendo no WhatsApp e a mensagem fica guardada (histórico, opt-out, auditoria).
 */
export function MessageMenu({
  conversationId,
  messageId,
}: {
  conversationId: string;
  messageId: string;
}) {
  const [confirm, setConfirm] = useState(false);
  const hide = useHideMessage();
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Ações da mensagem"
            className="absolute top-0.5 right-0.5 size-6 rounded-full bg-inherit opacity-0 group-focus-within/msg:opacity-100 group-hover/msg:opacity-100 data-[state=open]:opacity-100"
          >
            <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="conversas-theme w-48">
          <DropdownMenuItem onSelect={() => setConfirm(true)}>
            <Trash2 aria-hidden="true" />
            Apagar para mim
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={confirm}
        onOpenChange={(open) => {
          setConfirm(open);
          if (!open) hide.reset();
        }}
      >
        <DialogContent className="conversas-theme">
          <DialogHeader>
            <DialogTitle>Apagar mensagem para você?</DialogTitle>
            <DialogDescription>
              Some só da sua tela no Fareja. O contato continua vendo no WhatsApp, e a mensagem fica
              guardada no histórico da conversa.
            </DialogDescription>
          </DialogHeader>
          {hide.isError && (
            <p role="alert" className="text-sm text-danger">
              {describeError(hide.error)}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancelar
            </Button>
            <Button
              disabled={hide.isPending}
              onClick={() =>
                hide.mutate({ conversationId, messageId }, { onSuccess: () => setConfirm(false) })
              }
            >
              <ActionIcon icon={Trash2} busy={hide.isPending} />
              Apagar para mim
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
