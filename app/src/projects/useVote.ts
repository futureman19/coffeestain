import { useCallback, useState } from 'react';
import { useAuth } from '../identity/useAuth';
import { getJSON } from './api';

/** Members-only voting (owner rule): no sign-in + handle → opens the auth dialog instead. */
export function useVote() {
  const { token, me } = useAuth();
  const [busy, setBusy] = useState(false);

  const canVote = !!token && !!me?.has_handle;

  const vote = useCallback(
    async (appId: string): Promise<number | null> => {
      if (!token || !me?.has_handle) {
        window.dispatchEvent(new Event('cs-auth-open'));
        return null;
      }
      setBusy(true);
      try {
        const d = await getJSON<{ votes: number }>('/api/vote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ app_id: appId }),
        });
        return typeof d.votes === 'number' ? d.votes : null;
      } catch (e) {
        const err = e as { code?: string; message?: string };
        if (err.code === 'signin' || err.code === 'handle') window.dispatchEvent(new Event('cs-auth-open'));
        throw e;
      } finally {
        setBusy(false);
      }
    },
    [token, me],
  );

  return { vote, busy, canVote };
}
