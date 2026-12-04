import { api } from './client';
import type { TutorSessionRequest, TutorSessionResponse, TutorTranslateResponse } from '@/types/api';

export function startTutorSession(payload: TutorSessionRequest = {}): Promise<TutorSessionResponse> {
  return api.post<TutorSessionResponse>('/tutor/session', payload);
}

export async function translateTutorLine(text: string): Promise<string> {
  const res = await api.post<TutorTranslateResponse>('/tutor/translate', { text });
  return res.translation;
}
