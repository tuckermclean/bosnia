import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { SessionRunnerScreen } from '@/features/session/SessionRunnerScreen';

export default function SessionRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <SessionRunnerScreen sessionId={id} />;
}
