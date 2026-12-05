import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { sessionsApi } from '@/api';
import type { SessionAnswerRequest } from '@/types/api';

/**
 * A session is read fresh every time its screen opens: the screen resumes from
 * the recorded answers, so a cached copy must never seed it (`gcTime: 0` drops
 * the entry when the screen unmounts; the refetch settings cover a live one).
 */
export function useSession(id: string | undefined) {
  return useQuery({
    queryKey: ['session', id],
    queryFn: () => sessionsApi.get(id as string),
    enabled: !!id,
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function useCreateSession() {
  return useMutation({
    mutationFn: (body: { skillId: string } | { kind: 'practice' }) => sessionsApi.create(body),
  });
}

export function useAnswerSession(id: string) {
  return useMutation({
    mutationFn: (body: SessionAnswerRequest) => sessionsApi.answer(id, body),
  });
}

export function useCompleteSession(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => sessionsApi.complete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['progress'] });
      queryClient.invalidateQueries({ queryKey: ['courses'] });
    },
  });
}
