import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { sessionsApi } from '@/api';
import type { SessionAnswerRequest } from '@/types/api';

export function useSession(id: string | undefined) {
  return useQuery({
    queryKey: ['session', id],
    queryFn: () => sessionsApi.get(id as string),
    enabled: !!id,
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
