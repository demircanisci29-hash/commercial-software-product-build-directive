import { keepPreviousData, useMutation, useQuery, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { Me, PublicInfo, Workspace } from '@obelus/shared';
import { Failure, api } from './api.ts';
import { say } from '@obelus/i18n';

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/auth/me'), staleTime: 60_000 });
export const usePublicInfo = () => useQuery({ queryKey: ['info'], queryFn: () => api.get<PublicInfo>('/info'), staleTime: Infinity });

/** Data that belongs to one company. All of it is refreshed together after a change. */
export function useCompanyData<T>(ws: string, path: string, options: { enabled?: boolean; keep?: boolean } = {}) {
  return useQuery({
    queryKey: ['w', ws, path],
    queryFn: () => api.get<T>(`/w/${ws}${path}`),
    enabled: options.enabled ?? true,
    // Changing a filter keeps the old rows on screen until the new ones are there.
    ...(options.keep ? { placeholderData: keepPreviousData } : {}),
  });
}

/** The company itself. While invoices are being checked it is asked again, and everything reloads when that is done. */
export function useWorkspace(ws: string) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['w', ws, ''],
    queryFn: () => api.get<Workspace>(`/w/${ws}`),
    refetchInterval: (q) => (q.state.data?.auditing ? 700 : false),
  });
  const auditing = query.data?.auditing ?? false;
  const before = useRef(auditing);
  useEffect(() => {
    if (before.current && !auditing) void client.invalidateQueries({ queryKey: ['w', ws] });
    before.current = auditing;
  }, [auditing, client, ws]);
  return query;
}

/** A change to company data. Refreshes everything about the company afterwards. */
export function useChange<Input = void, Output = unknown>(
  ws: string,
  action: (input: Input) => Promise<Output>,
  options: { done?: (output: Output, input: Input) => void } = {},
): UseMutationResult<Output, Failure, Input> {
  const client = useQueryClient();
  return useMutation<Output, Failure, Input>({
    mutationFn: action,
    onSuccess: async (output, input) => {
      options.done?.(output, input);
      await client.invalidateQueries({ queryKey: ['w', ws] });
    },
  });
}

/** Asks again whenever a choice changes. An older answer that arrives late is dropped, so it cannot replace a newer one. */
export function useNewest<Input, Output>(ask: (input: Input) => Promise<Output>, answered: (output: Output, input: Input) => void): UseMutationResult<{ turn: number; output: Output }, Failure, Input> {
  const turn = useRef(0);
  return useMutation<{ turn: number; output: Output }, Failure, Input>({
    mutationFn: async (input) => {
      turn.current += 1;
      const mine = turn.current;
      return { turn: mine, output: await ask(input) };
    },
    onSuccess: ({ turn: mine, output }, input) => {
      if (mine === turn.current) answered(output, input);
    },
  });
}

export const asFailure = (error: unknown): Failure =>
  error instanceof Failure ? error : new Failure(0, { code: 'unexpected', message: say`Something went wrong. Please reload the page.` });
