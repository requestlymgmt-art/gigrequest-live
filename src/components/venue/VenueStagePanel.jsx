// src/components/venue/VenueStagePanel.jsx
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  Key,
  QrCode,
  Radio,
  RefreshCw,
  Clock,
  UserCheck,
  UserX,
  CheckCircle2,
  ExternalLink,
  LogOut,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import toast from 'react-hot-toast';

export default function VenueStagePanel({ profile, effectiveBandId, onProfileRefresh }) {
  const isVenue = profile?.profile_type === 'venue';

  // Venue-owner states
  const [venuePin, setVenuePin] = useState(profile?.venue_pin || '');
  const [nextPerformerName, setNextPerformerName] = useState(profile?.next_performer_name || '');
  const [nextPerformerTime, setNextPerformerTime] = useState(profile?.next_performer_time || '');
  // Venue website is stored in profiles.cover_url (unused for venues) so no DB migration is required
  const [venueWebsite, setVenueWebsite] = useState(profile?.cover_url || '');
  const [activePerformer, setActivePerformer] = useState(null);
  const [savingVenue, setSavingVenue] = useState(false);

  // Performer check-in states
  const [pinInput, setPinInput] = useState('');
  const [checkingIn, setCheckingIn] = useState(false);
  const [assignedVenue, setAssignedVenue] = useState(null);

  useEffect(() => {
    setVenuePin(profile?.venue_pin || '');
    setNextPerformerName(profile?.next_performer_name || '');
    setNextPerformerTime(profile?.next_performer_time || '');
    setVenueWebsite(profile?.cover_url || '');
  }, [profile?.venue_pin, profile?.next_performer_name, profile?.next_performer_time, profile?.cover_url]);

  // Load currently assigned performer (for venue) or currently assigned venue (for performer)
  useEffect(() => {
    const loadAssignment = async () => {
      if (isVenue) {
        if (profile?.active_performer_id) {
          const { data } = await supabase
            .from('profiles')
            .select('id, band_name, slug, genre, avatar_url')
            .eq('id', profile.active_performer_id)
            .maybeSingle();
          setActivePerformer(data || null);
        } else {
          setActivePerformer(null);
        }
      } else if (effectiveBandId) {
        const { data } = await supabase
          .from('profiles')
          .select('id, band_name, slug')
          .eq('profile_type', 'venue')
          .eq('active_performer_id', effectiveBandId)
          .maybeSingle();
        setAssignedVenue(data || null);
      }
    };
    loadAssignment();
  }, [isVenue, profile?.active_performer_id, effectiveBandId]);

  const handleSaveVenueSettings = async (e) => {
    e?.preventDefault();
    if (!profile?.id) return;
    const cleanPin = venuePin.trim();
    if (!cleanPin || cleanPin.length < 4) {
      toast.error('Venue PIN must be at least 4 digits');
      return;
    }
    setSavingVenue(true);
    try {
      let cleanWebsite = venueWebsite.trim();
      if (cleanWebsite && !/^https?:\/\//i.test(cleanWebsite)) {
        cleanWebsite = `https://${cleanWebsite}`;
      }
      const { error } = await supabase
        .from('profiles')
        .update({
          venue_pin: cleanPin,
          next_performer_name: nextPerformerName.trim(),
          next_performer_time: nextPerformerTime.trim(),
          cover_url: cleanWebsite,
        })
        .eq('id', profile.id);

      if (error) throw error;
      toast.success('Venue PIN & idle schedule saved!');
      onProfileRefresh?.();
    } catch (err) {
      console.error('Save venue settings error:', err);
      toast.error(err.message || 'Could not save venue settings');
    } finally {
      setSavingVenue(false);
    }
  };

  const handleRegeneratePin = async () => {
    const newPin = String(Math.floor(1000 + Math.random() * 9000));
    setVenuePin(newPin);
    if (!profile?.id) return;
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ venue_pin: newPin })
        .eq('id', profile.id);
      if (error) throw error;
      toast.success(`New Stage PIN generated: ${newPin}`);
      onProfileRefresh?.();
    } catch (err) {
      toast.error('Could not update PIN');
    }
  };

  const handleUnassignPerformer = async () => {
    if (!profile?.id) return;
    setSavingVenue(true);
    try {
      const prevPerformerId = profile.active_performer_id;
      const { error } = await supabase
        .from('profiles')
        .update({ active_performer_id: null })
        .eq('id', profile.id);
      if (error) throw error;
      if (prevPerformerId) {
        await supabase
          .from('events')
          .update({ status: 'ended', ended_at: new Date().toISOString() })
          .eq('band_id', prevPerformerId)
          .eq('venue', profile.id)
          .eq('status', 'live');
      }
      setActivePerformer(null);
      toast.success('Performer unassigned. Venue QR is now in Idle Mode.');
      onProfileRefresh?.();
    } catch (err) {
      toast.error('Could not unassign performer');
    } finally {
      setSavingVenue(false);
    }
  };

  const handlePerformerCheckIn = async (e) => {
    e.preventDefault();
    const cleanPin = pinInput.trim();
    if (!cleanPin || !effectiveBandId) {
      toast.error('Enter the venue PIN code');
      return;
    }
    setCheckingIn(true);
    try {
      const { data: venue, error: findErr } = await supabase
        .from('profiles')
        .select('id, band_name, slug, active_performer_id')
        .eq('profile_type', 'venue')
        .eq('venue_pin', cleanPin)
        .maybeSingle();

      if (findErr) throw findErr;
      if (!venue) {
        toast.error('No venue found with that PIN code');
        return;
      }

      if (venue.active_performer_id && venue.active_performer_id !== effectiveBandId) {
        toast.error(`Another performer is currently assigned to ${venue.band_name}. Only 1 performer can be assigned at a time.`);
        return;
      }

      const { error: assignErr } = await supabase
        .from('profiles')
        .update({ active_performer_id: effectiveBandId })
        .eq('id', venue.id);

      if (assignErr) throw assignErr;
      try {
        await supabase.from('events').insert({
          band_id: effectiveBandId,
          title: `Live at ${venue.band_name}`,
          venue: venue.id,
          status: 'live',
          started_at: new Date().toISOString(),
        });
      } catch (_) {
        // Non-blocking session tracking
      }
      setAssignedVenue(venue);
      setPinInput('');
      toast.success(`Checked in to ${venue.band_name}! Fans scanning the venue QR now see your setlist.`);
    } catch (err) {
      console.error('Venue check-in error:', err);
      toast.error(err.message || 'Could not check in to venue');
    } finally {
      setCheckingIn(false);
    }
  };

  const handlePerformerLeaveVenue = async () => {
    if (!assignedVenue?.id) return;
    setCheckingIn(true);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ active_performer_id: null })
        .eq('id', assignedVenue.id);

      if (error) throw error;
      try {
        await supabase
          .from('events')
          .update({ status: 'ended', ended_at: new Date().toISOString() })
          .eq('band_id', effectiveBandId)
          .eq('venue', assignedVenue.id)
          .eq('status', 'live');
      } catch (_) {
        // Non-blocking
      }
      toast.success(`Signed off from ${assignedVenue.band_name}. Venue returned to Idle Mode.`);
      setAssignedVenue(null);
    } catch (err) {
      toast.error('Could not leave venue stage');
    } finally {
      setCheckingIn(false);
    }
  };

  // RENDER FOR VENUE OWNER
  if (isVenue) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', marginBottom: '2rem' }}>
        <div
          className="glass-card"
          style={{
            borderColor: 'rgba(59, 130, 246, 0.35)',
            background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.08), rgba(15, 23, 42, 0.9))',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1.25rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <div style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                background: 'rgba(59, 130, 246, 0.2)',
                color: '#60a5fa',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
                <Building2 size={22} />
              </div>
              <div>
                <span className="badge badge-blue" style={{ fontSize: '0.7rem', marginBottom: '0.25rem' }}>
                  VENUE STAGE HUB
                </span>
                <h2 style={{ fontSize: '1.35rem', margin: 0 }}>{profile.band_name}</h2>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
              <Link to="/qr-code" className="btn btn-primary btn-sm">
                <QrCode size={15} />
                <span>Venue QR Code</span>
              </Link>
              <Link to={`/${profile.slug}`} state={{ fromApp: true }} className="btn btn-outline btn-sm">
                <ExternalLink size={15} />
                <span>Preview Venue Page</span>
              </Link>
            </div>
          </div>

          {/* Current Performer Status */}
          <div style={{
            padding: '1.1rem',
            borderRadius: '12px',
            background: activePerformer ? 'rgba(16, 185, 129, 0.1)' : 'rgba(245, 158, 11, 0.08)',
            border: `1px solid ${activePerformer ? 'rgba(16, 185, 129, 0.3)' : 'rgba(245, 158, 11, 0.25)'}`,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '1rem',
            marginBottom: '1.25rem',
          }}>
            {activePerformer ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <UserCheck size={22} color="#34d399" />
                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#6ee7b7', textTransform: 'uppercase' }}>
                      Currently Assigned Performer (1 at a time)
                    </div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#fff' }}>
                      {activePerformer.band_name}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleUnassignPerformer}
                  disabled={savingVenue}
                  className="btn btn-outline btn-sm"
                  style={{ borderColor: 'rgba(239, 68, 68, 0.45)', color: '#f87171' }}
                >
                  <UserX size={15} />
                  <span>End Set / Unassign</span>
                </button>
              </>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <Clock size={22} color="#fbbf24" />
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#fbbf24', textTransform: 'uppercase' }}>
                    Venue QR is in Idle Mode
                  </div>
                  <div style={{ fontSize: '0.92rem', color: 'var(--text-muted)' }}>
                    No performer assigned. Fans see:{' '}
                    <strong style={{ color: '#fff' }}>
                      {nextPerformerName ? `${nextPerformerName}` : 'Next Performer TBA'}
                      {nextPerformerTime ? ` at ${nextPerformerTime}` : ''}
                    </strong>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* PIN & Next Performer Form */}
          <form onSubmit={handleSaveVenueSettings} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
            <div>
              <label className="label">Performer Check-In PIN</label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  type="text"
                  value={venuePin}
                  onChange={(e) => setVenuePin(e.target.value)}
                  placeholder="4-6 digit PIN"
                  className="input-field"
                  style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, letterSpacing: '0.15em' }}
                  maxLength={8}
                />
                <button
                  type="button"
                  onClick={handleRegeneratePin}
                  className="btn btn-outline btn-sm"
                  title="Generate new random PIN"
                >
                  <RefreshCw size={15} />
                </button>
              </div>
            </div>

            <div>
              <label className="label">Next Performer (Idle Mode)</label>
              <input
                type="text"
                value={nextPerformerName}
                onChange={(e) => setNextPerformerName(e.target.value)}
                placeholder="e.g. Velvet & Soul"
                className="input-field"
              />
            </div>

            <div>
              <label className="label">Next Performer Stage Time</label>
              <input
                type="text"
                value={nextPerformerTime}
                onChange={(e) => setNextPerformerTime(e.target.value)}
                placeholder="e.g. Tonight at 8:30 PM"
                className="input-field"
              />
            </div>

            <div>
              <label className="label">Venue Website (Idle Mode Link)</label>
              <input
                type="url"
                value={venueWebsite}
                onChange={(e) => setVenueWebsite(e.target.value)}
                placeholder="https://yourvenue.com"
                className="input-field"
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <button type="submit" disabled={savingVenue} className="btn btn-primary" style={{ width: '100%' }}>
                <CheckCircle2 size={16} />
                <span>{savingVenue ? 'Saving...' : 'Save Venue Settings'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // RENDER FOR PERFORMER / BAND
  return (
    <div
      className="glass-card"
      style={{
        marginBottom: '1.5rem',
        padding: '1rem 1.25rem',
        borderColor: assignedVenue ? 'rgba(16, 185, 129, 0.35)' : 'rgba(59, 130, 246, 0.25)',
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '1rem',
      }}
    >
      {assignedVenue ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              background: 'rgba(16, 185, 129, 0.15)',
              color: '#34d399',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
              <Radio size={18} />
            </div>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#34d399', textTransform: 'uppercase' }}>
                Assigned to Venue QR Code
              </div>
              <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#fff' }}>
                Playing at {assignedVenue.band_name}{' '}
                <span style={{ color: 'var(--text-muted)', fontWeight: 500, fontSize: '0.82rem' }}>
                  (/live/{assignedVenue.slug})
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handlePerformerLeaveVenue}
            disabled={checkingIn}
            className="btn btn-outline btn-sm"
            style={{ borderColor: 'rgba(239, 68, 68, 0.4)', color: '#f87171' }}
          >
            <LogOut size={14} />
            <span>Leave Venue Stage</span>
          </button>
        </>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              background: 'rgba(59, 130, 246, 0.15)',
              color: '#60a5fa',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
              <Key size={18} />
            </div>
            <div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#fff' }}>
                Performing at a Requestly Venue?
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                Enter the venue&apos;s stage PIN to connect your setlist to their QR code.
              </div>
            </div>
          </div>

          <form onSubmit={handlePerformerCheckIn} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <input
              type="text"
              placeholder="Venue PIN"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              className="input-field"
              style={{ width: '130px', padding: '0.45rem 0.75rem', fontFamily: 'var(--font-mono)', letterSpacing: '0.1em' }}
              maxLength={8}
            />
            <button type="submit" disabled={checkingIn} className="btn btn-primary btn-sm">
              {checkingIn ? 'Checking In...' : 'Check In'}
            </button>
          </form>
        </>
      )}
    </div>
  );
}
