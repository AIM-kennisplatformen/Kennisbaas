import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { YjsContext } from '../contexts/YjsContext';
import { authedJson } from '../utils/apiClient';
import { getCurrentEntry, getStoredUserSession } from '../utils/authSession';
import { changesAcknowledgmentKey, parseChangesAcknowledgment, readChangesAcknowledgment, writeChangesAcknowledgment } from '../utils/changesAcknowledgment';

const validSequence = (value) => Number.isSafeInteger(value) && value >= 0;

/** Metadata can signal activity, but only the committed reader can acknowledge it. */
export function useChangesUnseen({ kbId, accountId, kbSlug, token, enabled }) {
  const owner = enabled ? JSON.stringify([kbId, accountId, kbSlug, token]) : null;
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const key = enabled ? changesAcknowledgmentKey(kbId, accountId) : null;
  const marker = useMemo(() => ({ sequence: key ? readChangesAcknowledgment(key) : 0 }), [key]);
  const [, updateMarker] = useState(0);
  const lifetime = useMemo(() => ({ owner, controller: null, queued: false, timer: null, retired: false, blocked: false }), [owner]);
  const [summary, setSummary] = useState(null);
  const [accessError, setAccessError] = useState(null);
  const collaboration = useContext(YjsContext);
  const provider = collaboration?.provider ?? null;
  const generation = collaboration?.roomGeneration ?? null;
  const transportRef = useRef({ provider, generation });
  transportRef.current = { provider, generation };
  const subscribedTransportRef = useRef({ provider, generation });

  const current = useCallback(() => {
    if (!owner || lifetime.retired || lifetime.blocked || ownerRef.current !== owner) return false;
    const account = getStoredUserSession();
    const entry = getCurrentEntry(kbSlug);
    return account?.userId === accountId && account.token === token
      && entry?.kbId === kbId && entry.accountId === accountId;
  }, [accountId, kbId, kbSlug, lifetime, owner, token]);

  const failAccess = useCallback((error) => {
    if (!current()) return;
    lifetime.blocked = true;
    lifetime.controller?.abort();
    lifetime.controller = null;
    lifetime.queued = false;
    clearTimeout(lifetime.timer);
    setSummary(null);
    setAccessError({ owner, message: error.message });
  }, [current, lifetime, owner]);

  const refresh = useCallback(async function refreshSummary() {
    if (!current()) return;
    clearTimeout(lifetime.timer);
    if (lifetime.controller) { lifetime.queued = true; return; }
    const controller = new AbortController();
    lifetime.controller = controller;
    const active = () => current() && lifetime.controller === controller && !controller.signal.aborted;
    let expiry = null;
    try {
      const response = await authedJson(`/knowledgebases/${encodeURIComponent(kbSlug)}/changes/summary`, { signal: controller.signal });
      if (!active()) return;
      if (response?.kb_id !== kbId || response.account_id !== accountId || !validSequence(response.revision)
        || !validSequence(response.latest_other_content_sequence)
        || (response.next_expiry_at !== null && (typeof response.next_expiry_at !== 'string' || !Number.isFinite(Date.parse(response.next_expiry_at))))) {
        throw new Error('The Changes metadata does not belong to this knowledgebase and account or is invalid.');
      }
      expiry = response.next_expiry_at;
      // Expiry and net-zero suppression can lower this marker. Never max-merge metadata.
      setSummary({ ...response, identity: key });
    } catch (error) {
      if (!active()) return;
      if ([401, 403, 404].includes(error.status)) failAccess(error);
    } finally {
      if (active()) {
        lifetime.controller = null;
        const queued = lifetime.queued;
        lifetime.queued = false;
        if (queued) void refreshSummary();
        else {
          const delay = expiry === null ? 30_000 : Math.min(30_000, Math.max(1_000, Date.parse(expiry) - Date.now()));
          lifetime.timer = setTimeout(refreshSummary, delay);
        }
      }
    }
  }, [accountId, current, failAccess, kbId, kbSlug, key, lifetime]);

  useEffect(() => {
    lifetime.retired = false;
    void refresh();
    const visible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', visible);
    return () => {
      lifetime.retired = true;
      lifetime.controller?.abort();
      lifetime.controller = null;
      lifetime.queued = false;
      clearTimeout(lifetime.timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [lifetime, refresh]);

  useEffect(() => {
    const previous = subscribedTransportRef.current;
    subscribedTransportRef.current = { provider, generation };
    if (!provider || !generation) return undefined;
    const active = () => current() && transportRef.current.provider === provider && transportRef.current.generation === generation;
    const receive = ({ payload }) => {
      if (!active()) return;
      let message;
      try { message = JSON.parse(payload); } catch { return; }
      if (message?.type === 'changes-invalidated' && message.kb_id === kbId && message.room_generation === generation
        && validSequence(message.revision)) void refresh();
    };
    const synced = ({ state }) => { if (state && active()) void refresh(); };
    provider.on('stateless', receive);
    provider.on('synced', synced);
    if ((previous.provider !== provider || previous.generation !== generation) && provider.synced) void refresh();
    return () => { provider.off('stateless', receive); provider.off('synced', synced); };
  }, [current, generation, kbId, provider, refresh]);

  useEffect(() => {
    if (!key) return undefined;
    const storage = (event) => {
      if (event.key !== key || !current()) return;
      const stored = readChangesAcknowledgment(key);
      const next = Math.max(marker.sequence, parseChangesAcknowledgment(event.newValue), stored);
      if (next > stored) writeChangesAcknowledgment(key, next);
      if (next > marker.sequence) { marker.sequence = next; updateMarker((value) => value + 1); }
    };
    window.addEventListener('storage', storage);
    return () => window.removeEventListener('storage', storage);
  }, [current, key, marker]);

  const acknowledge = useCallback((snapshot) => {
    if (!current() || snapshot?.account_id !== accountId || !validSequence(snapshot.latest_other_content_sequence)) return;
    const stored = readChangesAcknowledgment(key);
    const next = Math.max(marker.sequence, stored, snapshot.latest_other_content_sequence);
    if (next > stored) writeChangesAcknowledgment(key, next);
    if (next > marker.sequence) { marker.sequence = next; updateMarker((value) => value + 1); }
  }, [accountId, current, key, marker]);

  const retry = useCallback(() => {
    if (ownerRef.current !== owner || lifetime.retired) return;
    lifetime.blocked = false;
    setAccessError(null);
    void refresh();
  }, [lifetime, owner, refresh]);
  const error = accessError?.owner === owner ? accessError : null;
  return { unseen: enabled && !error && summary?.identity === key && summary.latest_other_content_sequence > marker.sequence,
    acknowledge, failAccess, retry, accessError: error };
}
