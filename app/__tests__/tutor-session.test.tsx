/**
 * A14 tutor-session-one-shot (A14-AC-1..3).
 *
 * `useTutorSession` is driven through a small component inside a
 * QueryClientProvider (a fresh client per test). react-query's online and
 * focus managers are driven directly and restored after each test.
 */
import React from 'react';
import { Text } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from '@tanstack/react-query';
import { tutorApi } from '@/api';
import { useTutorSession } from '@/hooks/useTutor';

jest.mock('@/api', () => ({
  tutorApi: { startTutorSession: jest.fn() },
}));

const startTutorSession = jest.mocked(tutorApi.startTutorSession);

function session(n: number) {
  return { sessionId: `s${n}`, url: 'wss://lk.test', token: `token-${n}`, roomName: `room-${n}` };
}

function Probe() {
  const q = useTutorSession('A2', 'cafe');
  if (q.isError) return <Text testID="state">error</Text>;
  if (q.data) return <Text testID="state">{q.data.token}</Text>;
  return <Text testID="state">loading</Text>;
}

function renderProbe(client: QueryClient) {
  return render(
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>,
  );
}

const tick = (ms = 50) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

let client: QueryClient;

beforeEach(() => {
  startTutorSession.mockReset();
  client = new QueryClient();
});

afterEach(() => {
  client.clear();
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
});

describe('useTutorSession is one-shot', () => {
  it('A14-AC-2 mount: calls startTutorSession once with level and scenario and shows the token', async () => {
    startTutorSession.mockResolvedValueOnce(session(1));
    await renderProbe(client);
    await waitFor(() => expect(screen.getByTestId('state').props.children).toBe('token-1'));
    expect(startTutorSession).toHaveBeenCalledTimes(1);
    expect(startTutorSession).toHaveBeenCalledWith({ level: 'A2', scenario: 'cafe' });
  });

  it('A14-AC-1 reconnect: offline then online does not call again and keeps the first token', async () => {
    startTutorSession.mockResolvedValueOnce(session(1)).mockResolvedValueOnce(session(2));
    await renderProbe(client);
    await waitFor(() => expect(screen.getByTestId('state').props.children).toBe('token-1'));

    await act(async () => {
      onlineManager.setOnline(false);
    });
    await act(async () => {
      onlineManager.setOnline(true);
    });
    await tick();

    expect(startTutorSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('state').props.children).toBe('token-1');
  });

  it('A14-AC-2 focus: blur then focus does not call again', async () => {
    startTutorSession.mockResolvedValueOnce(session(1)).mockResolvedValueOnce(session(2));
    await renderProbe(client);
    await waitFor(() => expect(screen.getByTestId('state').props.children).toBe('token-1'));

    await act(async () => {
      focusManager.setFocused(false);
    });
    await act(async () => {
      focusManager.setFocused(true);
    });
    await tick();

    expect(startTutorSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('state').props.children).toBe('token-1');
  });

  it('A14-AC-2 failure: a rejected call shows the error and is not retried', async () => {
    startTutorSession.mockRejectedValue(new Error('boom'));
    await renderProbe(client);
    await waitFor(() => expect(screen.getByTestId('state').props.children).toBe('error'));
    await tick(200);
    expect(startTutorSession).toHaveBeenCalledTimes(1);
  });

  it('A14-AC-3 new mount: a second mount calls again and shows the new session', async () => {
    startTutorSession.mockResolvedValueOnce(session(1)).mockResolvedValueOnce(session(2));
    const first = await renderProbe(client);
    await waitFor(() => expect(screen.getByTestId('state').props.children).toBe('token-1'));

    await first.unmount();
    await tick();

    await renderProbe(client);
    await waitFor(() => expect(screen.getByTestId('state').props.children).toBe('token-2'));
    expect(startTutorSession).toHaveBeenCalledTimes(2);
  });
});
