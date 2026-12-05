import { api } from './client';
import type {
  Session,
  SessionAnswerRequest,
  SessionAnswerResponse,
  SessionCompleteResponse,
  SessionResponse,
} from '@/types/api';

export async function create(body: { skillId: string } | { kind: 'practice' }): Promise<Session> {
  const res = await api.post<SessionResponse>('/sessions', body);
  return res.session;
}

export async function get(id: string): Promise<Session> {
  const res = await api.get<SessionResponse>(`/sessions/${id}`);
  return res.session;
}

export function answer(id: string, body: SessionAnswerRequest): Promise<SessionAnswerResponse> {
  return api.post<SessionAnswerResponse>(`/sessions/${id}/answers`, body);
}

export function complete(id: string): Promise<SessionCompleteResponse> {
  return api.post<SessionCompleteResponse>(`/sessions/${id}/complete`);
}
