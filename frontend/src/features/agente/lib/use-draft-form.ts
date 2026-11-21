'use client';

import { useEffect, useRef } from 'react';
import {
  type DefaultValues,
  type FieldValues,
  useForm,
  type UseFormProps,
  useWatch,
} from 'react-hook-form';
import { useDraft } from '@/lib/hooks/use-draft';

/**
 * `useForm` cujo texto sobrevive a recarregar, falha de rede e sessão expirada (useDraft em
 * sessionStorage). `defaultValues` é o formulário vazio; chame `clear()` quando o servidor
 * confirmar e `discard()` para voltar ao vazio.
 */
export function useDraftForm<T extends FieldValues>(
  key: string,
  options: UseFormProps<T> & { defaultValues: T },
) {
  const empty = options.defaultValues;
  const [saved, setSaved, draft] = useDraft<T>(key, empty);
  const form = useForm<T>({ ...options, defaultValues: saved as DefaultValues<T> });
  const { control, reset } = form;
  const values = useWatch({ control });
  const json = JSON.stringify(values);

  // Guarda o que é digitado (useDraft não grava quando volta ao vazio).
  useEffect(() => {
    setSaved(JSON.parse(json) as T);
  }, [json, setSaved]);

  // A sessão pode chegar depois do 1º render: aplica uma vez o rascunho relido.
  const applied = useRef(false);
  useEffect(() => {
    if (draft.restored && !applied.current) {
      applied.current = true;
      reset(saved);
    }
  }, [draft.restored, reset, saved]);

  return {
    form,
    restored: draft.restored,
    clear: draft.clear,
    /** Esquece o rascunho e volta ao formulário vazio. */
    discard: () => {
      draft.clear();
      reset(empty);
    },
  };
}
