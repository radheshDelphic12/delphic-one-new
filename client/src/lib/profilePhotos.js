import { useEffect, useSyncExternalStore } from 'react';
import apiClient from './apiClient.js';

// Profile pictures. One request says who has a picture (and its version); each picture is fetched once as a blob (the API needs the
// sign-in header, so an <img src> cannot load it directly) and kept until its version changes.
const urls = new Map(); // userId -> { version, url }
const listeners = new Set();
let versions = null; // { userId: version } once loaded
let loading = null;
let snapshot = 0;

const emit = () => { snapshot += 1; listeners.forEach((l) => l()); };
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };

function loadIndex() {
  if (!loading) {
    loading = apiClient.get('/profile-photo').then(({ data }) => { versions = data.data || {}; }).catch(() => { versions = {}; }).finally(emit);
  }
  return loading;
}

async function fetchPhoto(userId, version) {
  try {
    const { data } = await apiClient.get(`/profile-photo/${userId}`, { responseType: 'blob' });
    const old = urls.get(userId);
    if (old?.url) URL.revokeObjectURL(old.url);
    urls.set(userId, { version, url: URL.createObjectURL(data) });
  } catch {
    urls.set(userId, { version, url: null });
  }
  emit();
}

/** The picture of one person as an object URL, or null (initials are shown). */
export function useProfilePhoto(userId) {
  useSyncExternalStore(subscribe, () => snapshot);
  useEffect(() => { if (userId && versions === null) loadIndex(); }, [userId]);
  const version = userId && versions ? versions[userId] : undefined;
  const have = userId ? urls.get(userId) : undefined;
  useEffect(() => {
    if (version !== undefined && (!have || have.version !== version)) {
      urls.set(userId, { version, url: have?.url || null }); // claim it so it is fetched once
      fetchPhoto(userId, version);
    }
  }, [userId, version]); // eslint-disable-line react-hooks/exhaustive-deps
  return userId && version !== undefined ? have?.url || null : null;
}

/** After the signed-in person uploads or removes their own picture. */
export async function uploadMyPhoto(userId, file) {
  const form = new FormData();
  form.append('photo', file);
  const { data } = await apiClient.put('/profile-photo', form);
  versions = { ...(versions || {}), [userId]: data.data.version };
  urls.delete(userId);
  emit();
}

export async function removeMyPhoto(userId) {
  await apiClient.delete('/profile-photo');
  const { [userId]: _gone, ...rest } = versions || {};
  versions = rest;
  const old = urls.get(userId);
  if (old?.url) URL.revokeObjectURL(old.url);
  urls.delete(userId);
  emit();
}

/** On sign-out: the next person starts clean. */
export function resetProfilePhotos() {
  urls.forEach((v) => { if (v.url) URL.revokeObjectURL(v.url); });
  urls.clear();
  versions = null;
  loading = null;
  emit();
}
