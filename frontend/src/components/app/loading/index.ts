/**
 * Sistema de carregamento (UI-03). Três estratégias, sem porcentagem falsa nem atraso
 * artificial:
 * - esqueleto com o formato do conteúdo: `TableSkeleton`, `CardGridSkeleton`,
 *   `ListSkeleton`, `DetailSkeleton`, `TextSkeleton` (+ `SkeletonRegion` para compor);
 * - `Spinner` / `useDelayedFlag` / `ActionIcon` (ícone de botão que vira spinner) para ação
 *   local curta (aparece só após 150 ms);
 * - `ProgressStatus` para tarefa longa (barra só com valor real da API; senão etapa em texto).
 */
export {
  CardGridSkeleton,
  DetailSkeleton,
  ListSkeleton,
  SkeletonRegion,
  TableSkeleton,
  TextSkeleton,
} from './skeletons';
export { LOADER_DELAY_MS, Spinner, useDelayedFlag } from './spinner';
export { ActionIcon } from './action-icon';
export { ProgressStatus } from './progress-status';
