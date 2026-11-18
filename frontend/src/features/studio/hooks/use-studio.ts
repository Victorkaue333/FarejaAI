'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createStudioProject, listStudioProjects, listStudioTemplates } from '../api/studio';
import type { CreateProjectInput } from '../schemas/project';

export const studioKeys = {
  templates: ['studio', 'templates'] as const,
  projects: ['studio', 'projects'] as const,
};

export const useStudioTemplates = () =>
  useQuery({ queryKey: studioKeys.templates, queryFn: () => listStudioTemplates() });
export const useStudioProjects = () =>
  useQuery({ queryKey: studioKeys.projects, queryFn: listStudioProjects });

export function useCreateStudioProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { input: CreateProjectInput; idempotencyKey: string }) =>
      createStudioProject(vars.input, vars.idempotencyKey),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: studioKeys.projects });
      void queryClient.invalidateQueries({ queryKey: ['crm'] });
    },
  });
}
