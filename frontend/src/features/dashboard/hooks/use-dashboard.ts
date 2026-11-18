'use client';

import { useQuery } from '@tanstack/react-query';
import { getAnalyticsSummary, listRecentActivities } from '../api/dashboard';
import { getBreakdowns, getFunnel, getTimeseries } from '../api/analytics';
import { type Period, periodQuery } from '../lib/period';

export const useAnalyticsSummary = () =>
  useQuery({ queryKey: ['analytics', 'summary'], queryFn: getAnalyticsSummary });
export const useRecentActivities = () =>
  useQuery({ queryKey: ['analytics', 'activities'], queryFn: listRecentActivities });

// A chave inclui o período: trocar de período busca de novo; componentes no mesmo período compartilham o cache.
const key = (route: string, p: Period) => ['analytics', route, periodQuery(p)] as const;
export const useTimeseries = (p: Period) =>
  useQuery({ queryKey: key('timeseries', p), queryFn: () => getTimeseries(p) });
export const useFunnel = (p: Period) =>
  useQuery({ queryKey: key('funnel', p), queryFn: () => getFunnel(p) });
export const useBreakdowns = (p: Period) =>
  useQuery({ queryKey: key('breakdowns', p), queryFn: () => getBreakdowns(p) });
