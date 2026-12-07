// src/components/setlist/SingerSwitcherCard.jsx
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Mic2,
  Plus,
  Copy,
  Trash2,
  Check,
  X,
  Search,
  ListChecks,
} from 'lucide-react';
import { supabase, DEMO_BAND_ID } from '../../lib/supabase';
import toast from 'react-hot-toast';

const DEMO_SINGERS_KEY = 'requestly_demo_singers_v1';

export default function SingerSwitcherCard({
  effectiveBandId,
  isDemoMode,
  profile,
  songs,
  onProfileRefresh,
}) {
  const [singers, setSingers] = useState([]);
  const [activeSingerId, setActiveSingerId] = useState(profile?.active_singer_id || null);
  const [loadingSingers, setLoadingSingers] = useState(true);

  // Add / Copy Singer Modal
  const [showAddSingerModal, setShowAddSingerModal] = useState(false);
  const [newSingerName, setNewSingerName] = useState('');
  const [copySourceId, setCopySourceId] = useState('all'); // 'all' | 'empty' | singer.id
  const [savingSinger, setSavingSinger] = useState(false);

  // Customize Singer Songs Modal
  const [editingSinger, setEditingSinger] = useState(null);
  const [selectedSongIds, setSelectedSongIds] = useState(new Set());
  const [songSearch, setSongSearch] = useState('');

  useEffect(() => {
    setActiveSingerId(profile?.active_singer_id || null);
  }, [profile?.active_singer_id]);

  const fetchSingers = async () => {
    if (!effectiveBandId) return;
    setLoadingSingers(true);
    try {
      if (isDemoMode || effectiveBandId === DEMO_BAND_ID) {
        const raw = localStorage.getItem(DEMO_SINGERS_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        setSingers(Array.isArray(parsed) ? parsed : []);
        const savedActive = localStorage.getItem('requestly_demo_active_singer_id');
        setActiveSingerId(savedActive || null);
        return;
      }

      const { data, error } = await supabase
        .from('band_singers')
        .select('*')
        .eq('band_id', effectiveBandId)
        .order('created_at', { ascending: true });

      if (error) {
        // Table may not be migrated yet — fail gracefully without breaking Setlist
        console.debug('band_singers load notice:', error.message);
        setSingers([]);
        return;
      }
      setSingers(data || []);
    } catch {
      setSingers([]);
    } finally {
      setLoadingSingers(false);
    }
  };

  useEffect(() => {
    fetchSingers();
  }, [effectiveBandId]);

  const persistDemoSingers = (nextList) => {
    try {
      localStorage.setItem(DEMO_SINGERS_KEY, JSON.stringify(nextList));
    } catch {}
  };

  const handleToggleSinger = async (singer) => {
    const nextActiveId = activeSingerId === singer.id ? null : singer.id;
    setActiveSingerId(nextActiveId);

    if (isDemoMode || effectiveBandId === DEMO_BAND_ID) {
      if (nextActiveId) {
        localStorage.setItem('requestly_demo_active_singer_id', nextActiveId);
        toast.success(`Tonight's singer set to ${singer.name}!`);
      } else {
        localStorage.removeItem('requestly_demo_active_singer_id');
        toast.success('Switched back to Full Band Setlist');
      }
      return;
    }

    try {
      const { error } = await supabase
        .from('profiles')
        .update({ active_singer_id: nextActiveId })
        .eq('id', effectiveBandId);

      if (error) throw error;
      onProfileRefresh?.();
      toast.success(
        nextActiveId
          ? `Tonight's singer set to ${singer.name}! Fans now see ${singer.name}'s songs.`
          : 'Switched back to Full Band Setlist'
      );
    } catch (err) {
      setActiveSingerId(profile?.active_singer_id || null);
      toast.error(err.message || 'Could not switch active singer');
    }
  };

  const handleCreateSinger = async (e) => {
    e.preventDefault();
    const cleanName = newSingerName.trim();
    if (!cleanName) {
      toast.error('Please enter the singer name');
      return;
    }

    let initialSongIds = [];
    if (copySourceId === 'all') {
      initialSongIds = songs.map((s) => s.id);
    } else if (copySourceId !== 'empty') {
      const sourceSinger = singers.find((s) => s.id === copySourceId);
      initialSongIds = Array.isArray(sourceSinger?.song_ids) ? [...sourceSinger.song_ids] : [];
    }

    setSavingSinger(true);
    try {
      if (isDemoMode || effectiveBandId === DEMO_BAND_ID) {
        const created = {
          id: `singer_${Date.now()}`,
          band_id: effectiveBandId,
          name: cleanName,
          song_ids: initialSongIds,
          created_at: new Date().toISOString(),
        };
        const nextList = [...singers, created];
        setSingers(nextList);
        persistDemoSingers(nextList);
        setShowAddSingerModal(false);
        setNewSingerName('');
        setCopySourceId('all');
        openCustomizeModal(created);
        toast.success(`Added ${cleanName}! Check/uncheck songs below.`);
        return;
      }

      const { data, error } = await supabase
        .from('band_singers')
        .insert({
          band_id: effectiveBandId,
          name: cleanName,
          song_ids: initialSongIds,
        })
        .select()
        .single();

      if (error) throw error;

      setSingers((prev) => [...prev, data]);
      setShowAddSingerModal(false);
      setNewSingerName('');
      setCopySourceId('all');
      openCustomizeModal(data);
      toast.success(`Added ${cleanName}! Check/uncheck their songs below.`);
    } catch (err) {
      toast.error(err.message || 'Could not add singer. Ensure band_singers table exists in Supabase.');
    } finally {
      setSavingSinger(false);
    }
  };

  const handleOpenCopyFromSinger = (singer) => {
    setNewSingerName(`${singer.name} (Copy)`);
    setCopySourceId(singer.id);
    setShowAddSingerModal(true);
  };

  const openCustomizeModal = (singer) => {
    setEditingSinger(singer);
    setSelectedSongIds(new Set(Array.isArray(singer.song_ids) ? singer.song_ids : []));
    setSongSearch('');
  };

  const handleSaveSingerSongs = async () => {
    if (!editingSinger) return;
    const updatedIds = Array.from(selectedSongIds);
    setSavingSinger(true);
    try {
      if (isDemoMode || effectiveBandId === DEMO_BAND_ID) {
        const nextList = singers.map((s) =>
          s.id === editingSinger.id ? { ...s, song_ids: updatedIds } : s
        );
        setSingers(nextList);
        persistDemoSingers(nextList);
        setEditingSinger(null);
        toast.success(`Saved ${updatedIds.length} songs for ${editingSinger.name}`);
        return;
      }

      const { error } = await supabase
        .from('band_singers')
        .update({ song_ids: updatedIds })
        .eq('id', editingSinger.id);

      if (error) throw error;

      setSingers((prev) =>
        prev.map((s) => (s.id === editingSinger.id ? { ...s, song_ids: updatedIds } : s))
      );
      setEditingSinger(null);
      toast.success(`Saved ${updatedIds.length} songs for ${editingSinger.name}`);
    } catch (err) {
      toast.error('Could not save singer songs');
    } finally {
      setSavingSinger(false);
    }
  };

  const handleDeleteSinger = async (singer) => {
    if (!window.confirm(`Remove singer "${singer.name}"? Your main band songs will not be deleted.`)) return;
    try {
      if (activeSingerId === singer.id) {
        await handleToggleSinger(singer);
      }

      if (isDemoMode || effectiveBandId === DEMO_BAND_ID) {
        const nextList = singers.filter((s) => s.id !== singer.id);
        setSingers(nextList);
        persistDemoSingers(nextList);
        toast.success(`Removed ${singer.name}`);
        return;
      }

      const { error } = await supabase.from('band_singers').delete().eq('id', singer.id);
      if (error) throw error;
      setSingers((prev) => prev.filter((s) => s.id !== singer.id));
      toast.success(`Removed ${singer.name}`);
    } catch (err) {
      toast.error('Could not remove singer');
    }
  };

  const activeSinger = singers.find((s) => s.id === activeSingerId) || null;
  const modalFilteredSongs = songs.filter((s) => {
    if (!songSearch.trim()) return true;
    const q = songSearch.toLowerCase();
    return s.title?.toLowerCase().includes(q) || s.artist?.toLowerCase().includes(q);
  });

  return (
    <div
      className="glass-card"
      style={{
        marginBottom: '1.5rem',
        padding: '1.15rem 1.25rem',
        borderColor: activeSinger ? 'rgba(16, 185, 129, 0.4)' : 'var(--border-subtle)',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: singers.length > 0 ? '1rem' : '0' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          <div style={{
            width: '34px',
            height: '34px',
            borderRadius: '10px',
            background: activeSinger ? 'rgba(16, 185, 129, 0.16)' : 'rgba(59, 130, 246, 0.14)',
            color: activeSinger ? '#34d399' : '#60a5fa',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
            <Mic2 size={17} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <strong style={{ fontSize: '0.98rem', color: '#fff' }}>Tonight&apos;s Singer Setlist</strong>
              <span className={activeSinger ? 'badge badge-emerald' : 'badge badge-blue'} style={{ fontSize: '0.7rem' }}>
                {activeSinger ? `Active: ${activeSinger.name}` : 'Default: Full Band Setlist'}
              </span>
            </div>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: 0 }}>
              Turn ON 1 regular singer for tonight&apos;s gig, or leave all OFF to show your full band setlist.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setNewSingerName('');
            setCopySourceId('all');
            setShowAddSingerModal(true);
          }}
          className="btn btn-outline btn-sm"
          style={{ borderColor: 'rgba(59, 130, 246, 0.4)', color: '#60a5fa' }}
        >
          <Plus size={14} />
          <span>Add Singer</span>
        </button>
      </div>

      {!loadingSingers && singers.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
          {singers.map((singer) => {
            const isOn = activeSingerId === singer.id;
            const songCount = Array.isArray(singer.song_ids) ? singer.song_ids.length : 0;

            return (
              <div
                key={singer.id}
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.65rem',
                  padding: '0.65rem 0.85rem',
                  borderRadius: '10px',
                  background: isOn ? 'rgba(16, 185, 129, 0.1)' : 'rgba(255, 255, 255, 0.03)',
                  border: `1px solid ${isOn ? 'rgba(16, 185, 129, 0.35)' : 'var(--border-subtle)'}`,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                  <strong style={{ color: '#fff', fontSize: '0.92rem' }}>{singer.name}</strong>
                  <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    {songCount} {songCount === 1 ? 'song' : 'songs'}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => openCustomizeModal(singer)}
                    className="btn btn-outline btn-sm"
                    style={{ padding: '0.32rem 0.6rem', fontSize: '0.78rem' }}
                  >
                    <ListChecks size={13} />
                    <span>Songs</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenCopyFromSinger(singer)}
                    className="btn btn-outline btn-sm"
                    style={{ padding: '0.32rem 0.55rem', fontSize: '0.78rem' }}
                    title={`Copy ${singer.name}'s song list to a new singer`}
                  >
                    <Copy size={13} />
                    <span>Copy</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteSinger(singer)}
                    className="btn btn-outline btn-sm"
                    style={{ padding: '0.32rem 0.5rem', color: '#f87171' }}
                    title="Remove singer"
                  >
                    <Trash2 size={13} />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleSinger(singer)}
                    className="btn btn-sm"
                    style={{
                      minWidth: '64px',
                      justifyContent: 'center',
                      fontWeight: 800,
                      background: isOn ? '#10b981' : 'rgba(255, 255, 255, 0.08)',
                      color: isOn ? '#062c1e' : 'var(--text-muted)',
                      border: isOn ? '1px solid #34d399' : '1px solid var(--border-subtle)',
                    }}
                  >
                    {isOn ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Copy Singer Modal (rendered in portal so backdrop-filter card never traps fixed positioning) */}
      {showAddSingerModal && createPortal(
        <div className="modal-overlay" style={{ zIndex: 1200, alignItems: 'center', padding: '1rem' }}>
          <div className="modal-content" style={{ maxWidth: '430px', width: '100%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.25rem', margin: 0 }}>Add Regular Singer</h3>
              <button type="button" onClick={() => setShowAddSingerModal(false)} className="btn btn-outline btn-sm">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleCreateSinger}>
              <div style={{ marginBottom: '1rem' }}>
                <label className="label">Singer Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Maria, Jake, Sarah"
                  value={newSingerName}
                  onChange={(e) => setNewSingerName(e.target.value)}
                  className="input-field"
                  required
                />
              </div>

              <div style={{ marginBottom: '1.35rem' }}>
                <label className="label">Start / Copy Songs From</label>
                <select
                  value={copySourceId}
                  onChange={(e) => setCopySourceId(e.target.value)}
                  className="input-field"
                >
                  <option value="all">Full Band Setlist ({songs.length} songs)</option>
                  {singers.map((s) => (
                    <option key={s.id} value={s.id}>
                      Copy from {s.name} ({Array.isArray(s.song_ids) ? s.song_ids.length : 0} songs)
                    </option>
                  ))}
                  <option value="empty">Empty List (pick songs manually)</option>
                </select>
              </div>

              <div style={{ display: 'flex', gap: '0.65rem', justifyContent: 'flex-end' }}>
                <button type="button" onClick={() => setShowAddSingerModal(false)} className="btn btn-outline">
                  Cancel
                </button>
                <button type="submit" disabled={savingSinger} className="btn btn-primary">
                  {savingSinger ? 'Saving...' : 'Create & Customize Songs'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Customize Singer Songs Checklist Modal */}
      {editingSinger && createPortal(
        <div className="modal-overlay" style={{ zIndex: 1200 }}>
          <div className="modal-content" style={{ maxWidth: '520px', maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <div>
                <h3 style={{ fontSize: '1.25rem', margin: 0 }}>{editingSinger.name}&apos;s Songs</h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0 }}>
                  {selectedSongIds.size} of {songs.length} songs selected
                </p>
              </div>
              <button type="button" onClick={() => setEditingSinger(null)} className="btn btn-outline btn-sm">
                <X size={16} />
              </button>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', flex: '1 1 180px' }}>
                <Search size={14} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)' }} />
                <input
                  type="text"
                  placeholder="Search songs..."
                  value={songSearch}
                  onChange={(e) => setSongSearch(e.target.value)}
                  className="input-field"
                  style={{ paddingLeft: '2.1rem', paddingBlock: '0.45rem', fontSize: '0.84rem' }}
                />
              </div>
              <button
                type="button"
                onClick={() => setSelectedSongIds(new Set(songs.map((s) => s.id)))}
                className="btn btn-outline btn-sm"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => setSelectedSongIds(new Set())}
                className="btn btn-outline btn-sm"
              >
                Clear
              </button>
            </div>

            <div style={{ overflowY: 'auto', flex: 1, border: '1px solid var(--border-subtle)', borderRadius: '10px', marginBottom: '1rem' }}>
              {modalFilteredSongs.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  No songs match your search.
                </div>
              ) : (
                modalFilteredSongs.map((s) => {
                  const checked = selectedSongIds.has(s.id);
                  return (
                    <label
                      key={s.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.75rem',
                        padding: '0.65rem 0.85rem',
                        borderBottom: '1px solid rgba(255,255,255,0.05)',
                        cursor: 'pointer',
                        background: checked ? 'rgba(59, 130, 246, 0.08)' : 'transparent',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, color: '#fff', fontSize: '0.9rem' }}>{s.title}</div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{s.artist}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setSelectedSongIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(s.id)) next.delete(s.id);
                            else next.add(s.id);
                            return next;
                          });
                        }}
                        style={{ width: '18px', height: '18px', accentColor: '#3b82f6', flexShrink: 0 }}
                      />
                    </label>
                  );
                })
              )}
            </div>

            <div style={{ display: 'flex', gap: '0.65rem', justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setEditingSinger(null)} className="btn btn-outline">
                Cancel
              </button>
              <button type="button" onClick={handleSaveSingerSongs} disabled={savingSinger} className="btn btn-primary">
                <Check size={15} />
                <span>{savingSinger ? 'Saving...' : 'Save Singer Setlist'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
