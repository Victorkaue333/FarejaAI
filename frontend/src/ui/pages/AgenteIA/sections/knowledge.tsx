'use client';

import { useId, useState } from 'react';
import { Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { BookOpen, FileText, Upload } from 'lucide-react';
import { AnimatedIcon } from '@/components/app/animated-icon';
import { ActionIcon, ListSkeleton, ProgressStatus } from '@/components/app/loading';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, QueryState } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  useKnowledgeDocuments,
  usePermission,
  useUploadKnowledgeDocument,
} from '@/features/agente/hooks/use-agente';
import { useDraftForm } from '@/features/agente/lib/use-draft-form';
import {
  KNOWLEDGE_KINDS,
  knowledgeDocumentSchema,
  type KnowledgeDocumentInput,
} from '@/features/agente/schemas/knowledge-document';
import { describeError } from '@/lib/api/errors';
import { isMock } from '@/lib/env';
import { formatRelative } from '@/lib/format';
import {
  DraftRestoredNote,
  FictitiousNote,
  PermissionNote,
  indexStatusStyle,
  knowledgeKindLabel,
} from './shared';

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-sm font-medium text-danger">
      {message}
    </p>
  );
}

/** POST /v1/knowledge/documents (admin+). Também é o "Atualizar playbook" (nova versão do PLAYBOOK). */
export function UploadDialog({
  onDone,
  defaultKind = 'FAQ',
  label = 'Enviar documento',
  variant = 'default',
}: {
  onDone: (message: string) => void;
  defaultKind?: KnowledgeDocumentInput['kind'];
  label?: string;
  variant?: 'default' | 'outline';
}) {
  const [open, setOpen] = useState(false);
  const upload = useUploadKnowledgeDocument();
  const { allowed, hint } = usePermission('admin');
  const hintId = useId();
  // Texto longo: sobrevive a recarregar e a sessão expirada até o envio dar certo.
  const draft = useDraftForm<KnowledgeDocumentInput>(`conhecimento:envio:${defaultKind}`, {
    resolver: zodResolver(knowledgeDocumentSchema),
    defaultValues: { title: '', kind: defaultKind, content: '' },
  });
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = draft.form;

  const onSubmit = handleSubmit((values) =>
    upload.mutate(values, {
      onSuccess: (doc) => {
        onDone(`Documento “${doc.title}” enviado para indexação.`);
        draft.discard();
        setOpen(false);
      },
    }),
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) upload.reset();
      }}
    >
      <div className="flex flex-col gap-2">
        <DialogTrigger asChild>
          <Button
            variant={variant}
            className="w-fit"
            disabled={!allowed}
            aria-describedby={hint ? hintId : undefined}
          >
            <AnimatedIcon icon={Upload} /> {label}
          </Button>
        </DialogTrigger>
        <PermissionNote id={hintId} hint={hint} />
      </div>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enviar documento</DialogTitle>
          <DialogDescription>
            Somente conteúdo autorizado. O agente responde apenas com base nos documentos indexados.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          {draft.restored && (
            <DraftRestoredNote onDiscard={draft.discard}>
              Rascunho recuperado: este documento ainda não foi enviado.
            </DraftRestoredNote>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="doc-title">Título</Label>
            <Input
              id="doc-title"
              aria-invalid={!!errors.title}
              aria-describedby={errors.title ? 'doc-title-error' : undefined}
              {...register('title')}
            />
            <FieldError id="doc-title-error" message={errors.title?.message} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="doc-kind">Tipo</Label>
            <Controller
              control={control}
              name="kind"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="doc-kind" className="w-full" aria-invalid={!!errors.kind}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {KNOWLEDGE_KINDS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {knowledgeKindLabel[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            <FieldError id="doc-kind-error" message={errors.kind?.message} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="doc-content">Conteúdo</Label>
            <Textarea
              id="doc-content"
              rows={6}
              aria-invalid={!!errors.content}
              aria-describedby={errors.content ? 'doc-content-error' : undefined}
              {...register('content')}
            />
            <FieldError id="doc-content-error" message={errors.content?.message} />
          </div>
          {upload.isError && (
            <p role="alert" className="text-sm font-medium text-danger">
              {describeError(upload.error)}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={upload.isPending}>
              <ActionIcon icon={Upload} busy={upload.isPending} />
              {upload.isPending ? 'Enviando…' : 'Enviar para indexação'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Indexação RAG: a API só informa a situação de cada documento, então sem porcentagem. */
function IndexingStatus({ docs }: { docs: { index_status: string }[] }) {
  const pending = docs.filter((d) => d.index_status === 'PENDING').length;
  if (pending === 0) return null;
  return (
    <ProgressStatus
      label="Documentos na fila de indexação"
      stage="a situação se atualiza sozinha"
      counters={[
        { label: 'Indexados', value: docs.filter((d) => d.index_status === 'INDEXED').length },
        { label: 'Na fila', value: pending },
      ]}
    />
  );
}

export function KnowledgeSection() {
  const docs = useKnowledgeDocuments();
  const [announcement, setAnnouncement] = useState('');
  return (
    <SectionCard
      title="Base de conhecimento"
      description="Documentos autorizados e versionados que o agente pode citar"
      icon={BookOpen}
    >
      <UploadDialog onDone={setAnnouncement} />
      <p aria-live="polite" role="status" className="my-3 min-h-5 text-sm font-medium">
        {announcement}
      </p>
      <QueryState
        query={docs}
        loading={<ListSkeleton rows={4} className="rounded-lg border border-border" />}
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            title="Nenhum documento enviado"
            description="Comece pelo playbook comercial e pelas perguntas frequentes."
          />
        }
      >
        {(data) => (
          <div className="flex flex-col gap-3">
            <IndexingStatus docs={data} />
            <ul className="divide-y divide-border rounded-lg border border-border">
              {data.map((doc) => {
                const [tone, icon, label] = indexStatusStyle[doc.index_status];
                return (
                  <li
                    key={doc.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
                  >
                    <FileText
                      className="size-5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium break-words">{doc.title}</p>
                      <p className="text-sm text-muted-foreground">
                        {knowledgeKindLabel[doc.kind]} · versão {doc.version} · atualizado{' '}
                        <time dateTime={doc.updated_at}>{formatRelative(doc.updated_at)}</time>
                      </p>
                    </div>
                    <Pill tone={tone} icon={icon}>
                      {label}
                    </Pill>
                  </li>
                );
              })}
            </ul>
            {isMock() && <FictitiousNote />}
          </div>
        )}
      </QueryState>
    </SectionCard>
  );
}
