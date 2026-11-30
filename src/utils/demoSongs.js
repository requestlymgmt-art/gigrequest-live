// src/utils/demoSongs.js
// Persists fictional/demo band song list changes in localStorage so demo exploration
// records added, edited, toggled, and deleted songs across Setlist, Dashboard, and FanLivePage.
import { DEMO_BAND_ID } from '../lib/supabase';

const STORAGE_KEY = 'gigrequest_demo_songs_v1';

const DEFAULT_DEMO_SONGS = [
  {
    id: 'demo_song_1',
    band_id: DEMO_BAND_ID,
    title: 'Tennessee Whiskey',
    artist: 'Chris Stapleton',
    genre: 'Country',
    price: 10,
    is_active: true,
    note: 'Crowd favorite slow jam',
    times_requested: 14,
  },
  {
    id: 'demo_song_2',
    band_id: DEMO_BAND_ID,
    title: 'Valerie',
    artist: 'Amy Winehouse',
    genre: 'R&B / Soul',
    price: 8,
    is_active: true,
    note: 'Upbeat horn groove',
    times_requested: 11,
  },
  {
    id: 'demo_song_3',
    band_id: DEMO_BAND_ID,
    title: 'Superstition',
    artist: 'Stevie Wonder',
    genre: 'Funk',
    price: 10,
    is_active: true,
    note: 'Dance floor opener',
    times_requested: 9,
  },
  {
    id: 'demo_song_4',
    band_id: DEMO_BAND_ID,
    title: 'Dreams',
    artist: 'Fleetwood Mac',
    genre: 'Rock',
    price: 5,
    is_active: true,
    note: '',
    times_requested: 8,
  },
  {
    id: 'demo_song_5',
    band_id: DEMO_BAND_ID,
    title: 'September',
    artist: 'Earth, Wind & Fire',
    genre: 'Funk',
    price: 12,
    is_active: true,
    note: 'Full band vocal harmony',
    times_requested: 16,
  },
];

function readState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { added: [], updated: {}, deleted: [] };
    const parsed = JSON.parse(raw);
    return {
      added: Array.isArray(parsed.added) ? parsed.added : [],
      updated: parsed.updated && typeof parsed.updated === 'object' ? parsed.updated : {},
      deleted: Array.isArray(parsed.deleted) ? parsed.deleted : [],
    };
  } catch {
    return { added: [], updated: {}, deleted: [] };
  }
}

function writeState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('Could not persist demo songs:', err);
  }
}

export function mergeDemoSongs(supabaseSongs = []) {
  const state = readState();
  const deletedSet = new Set(state.deleted);

  const baseSongs =
    supabaseSongs && supabaseSongs.length > 0 ? supabaseSongs : DEFAULT_DEMO_SONGS;

  const combined = [...baseSongs, ...state.added]
    .filter((s) => !deletedSet.has(s.id))
    .map((s) => (state.updated[s.id] ? { ...s, ...state.updated[s.id] } : s));

  // Deduplicate by id and sort alphabetically by title
  const byId = new Map();
  combined.forEach((s) => byId.set(s.id, s));
  return Array.from(byId.values()).sort((a, b) =>
    (a.title || '').localeCompare(b.title || '')
  );
}

export function addDemoSong(song) {
  const state = readState();
  state.added.push(song);
  writeState(state);
  return song;
}

export function addDemoSongsBulk(songs) {
  const state = readState();
  state.added.push(...songs);
  writeState(state);
  return songs;
}

export function updateDemoSong(songId, patch) {
  const state = readState();
  const addedIdx = state.added.findIndex((s) => s.id === songId);
  if (addedIdx !== -1) {
    state.added[addedIdx] = { ...state.added[addedIdx], ...patch };
  } else {
    state.updated[songId] = { ...(state.updated[songId] || {}), ...patch };
  }
  writeState(state);
}

export function deleteDemoSong(songId) {
  const state = readState();
  state.added = state.added.filter((s) => s.id !== songId);
  if (!state.deleted.includes(songId)) {
    state.deleted.push(songId);
  }
  delete state.updated[songId];
  writeState(state);
}
