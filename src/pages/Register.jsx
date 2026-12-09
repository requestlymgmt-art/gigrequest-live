import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Radio, Music2, ArrowRight, Sparkles, Building2, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';

export default function Register() {
  const { signUp, enterDemoMode } = useAuth();
  const navigate = useNavigate();

  const [profileType, setProfileType] = useState('band');
  const [bandName, setBandName] = useState('');
  const [slug, setSlug] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleBandNameChange = (val) => {
    setBandName(val);
    if (!slug || slug === bandName.toLowerCase().replace(/[^a-z0-9-]/g, '-')) {
      setSlug(val.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-'));
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    if (!bandName.trim() || !slug.trim()) {
      toast.error(profileType === 'venue' ? 'Please enter your venue name and URL slug' : 'Please enter your band name and URL slug');
      return;
    }
    setLoading(true);
    try {
      await signUp(email, password, bandName.trim(), slug.trim(), profileType);
      toast.success(profileType === 'venue' ? 'Venue profile created! Your stage QR & PIN are ready.' : 'Band profile created! Welcome to Requestly!');
      navigate('/dashboard');
    } catch (err) {
      console.error('Registration error:', err);
      toast.error(err.message || 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenDemo = async () => {
    await enterDemoMode();
    toast.success('Loaded demo band');
    navigate('/dashboard');
  };

  return (
    <div style={{
      minHeight: '85vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '2rem 1rem'
    }}>
      <div className="glass-card" style={{ maxWidth: '460px', width: '100%', padding: '2.5rem 2rem' }}>
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div style={{
            width: '48px',
            height: '48px',
            borderRadius: '12px',
            background: 'linear-gradient(135deg, #3b82f6, #1d4ed8)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#fff',
            marginBottom: '1rem',
            boxShadow: '0 0 20px rgba(59, 130, 246, 0.45)'
          }}>
            <Radio size={24} />
          </div>
          <h2 style={{ fontSize: '1.85rem', marginBottom: '0.35rem' }}>
            {profileType === 'venue' ? 'Create Venue Account' : 'Create Band Account'}
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
            {profileType === 'venue'
              ? 'Get 1 permanent venue QR code and assign performers via PIN.'
              : 'Set your setlist, connect Stripe, and start taking paid requests.'}
          </p>
        </div>

        {/* Account Type Switcher: Band vs Venue */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem', marginBottom: '1.25rem' }}>
          <button
            type="button"
            onClick={() => setProfileType('band')}
            className={profileType === 'band' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
            style={{ justifyContent: 'center', padding: '0.65rem' }}
          >
            <Music2 size={15} />
            <span>Band / Performer</span>
          </button>
          <button
            type="button"
            onClick={() => setProfileType('venue')}
            className={profileType === 'venue' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
            style={{ justifyContent: 'center', padding: '0.65rem' }}
          >
            <Building2 size={15} />
            <span>Venue / Stage</span>
          </button>
        </div>

        <form onSubmit={handleRegister}>
          <div style={{ marginBottom: '1rem' }}>
            <label className="label">{profileType === 'venue' ? 'Venue Name *' : 'Band or Artist Name *'}</label>
            <input
              type="text"
              placeholder={profileType === 'venue' ? 'e.g. The Blue Note Lounge' : 'e.g. Neon Velvet, The Groove Band'}
              value={bandName}
              onChange={(e) => handleBandNameChange(e.target.value)}
              className="input-field"
              required
            />
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label className="label">Your Public Fan URL *</label>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <span style={{ padding: '0.75rem 0.65rem', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--border-subtle)', borderRight: 'none', borderRadius: 'var(--radius-md) 0 0 var(--radius-md)', fontSize: '0.85rem', color: 'var(--text-dim)' }}>
                /live/
              </span>
              <input
                type="text"
                placeholder="neon-velvet"
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
                className="input-field"
                style={{ borderRadius: '0 var(--radius-md) var(--radius-md) 0' }}
                required
              />
            </div>
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label className="label">Email Address *</label>
            <input
              type="email"
              placeholder="musician@band.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="input-field"
              required
            />
          </div>

          <div style={{ marginBottom: '1.5rem' }}>
            <label className="label">Password *</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input-field"
                style={{ paddingRight: '2.75rem' }}
                required
                minLength={6}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute',
                  right: '0.75rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  padding: '0.2rem',
                }}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="btn btn-primary btn-lg"
            style={{ width: '100%', marginBottom: '1rem' }}
          >
            <span>{loading ? 'Setting up Profile...' : (profileType === 'venue' ? 'Create Venue Account' : 'Create Musician Account')}</span>
            <ArrowRight size={18} />
          </button>
        </form>

        <div style={{ textAlign: 'center', borderTop: '1px solid var(--border-subtle)', paddingTop: '1.25rem', marginTop: '1rem' }}>
          <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)', marginBottom: '0.75rem' }}>
            Already have an account? <Link to="/login" style={{ color: '#3b82f6', fontWeight: 600 }}>Sign In</Link>
          </p>

          <button
            onClick={handleOpenDemo}
            className="btn btn-outline btn-sm"
            style={{ width: '100%' }}
          >
            <Sparkles size={14} color="#f59e0b" />
            <span>Or Explore Live Demo Band Immediately</span>
          </button>
        </div>
      </div>
    </div>
  );
}
