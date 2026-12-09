import React, { useState, useEffect, useCallback } from 'react';
import { Zap, RefreshCw, ExternalLink, CreditCard, AlertCircle, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  getInstantPayoutStatus,
  triggerInstantPayout,
  getStripeExpressLoginLink,
} from '../../lib/stripe';

function formatCents(cents) {
  return `$${((Number(cents) || 0) / 100).toFixed(2)}`;
}

export default function InstantPayoutCard({ stripeAccountId, compact = false }) {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [openingExpress, setOpeningExpress] = useState(false);
  const [lastPayout, setLastPayout] = useState(null);

  const isLiveAccount =
    stripeAccountId &&
    stripeAccountId.startsWith('acct_') &&
    !stripeAccountId.startsWith('acct_test_');

  const fetchStatus = useCallback(async () => {
    if (!isLiveAccount) return;
    setLoading(true);
    try {
      const data = await getInstantPayoutStatus(stripeAccountId);
      if (data && data.success) {
        setStatus(data);
      }
    } finally {
      setLoading(false);
    }
  }, [isLiveAccount, stripeAccountId]);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  if (!isLiveAccount) return null;

  const handleOpenExpressDashboard = async () => {
    setOpeningExpress(true);
    try {
      const res = await getStripeExpressLoginLink(stripeAccountId);
      if (res?.success && res.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      } else {
        toast.error(res?.error || 'Could not open Stripe Express dashboard');
      }
    } finally {
      setOpeningExpress(false);
    }
  };

  const handleConfirmInstantPayout = async () => {
    setProcessing(true);
    try {
      const res = await triggerInstantPayout(stripeAccountId);
      if (res?.success) {
        setLastPayout(res);
        setConfirming(false);
        toast.success(
          `⚡ Instant Payout sent! ${formatCents(res.netPayoutCents)} is on the way to ${res.destinationLabel || 'your card'}.`
        );
        fetchStatus();
      } else {
        toast.error(res?.error || 'Instant payout could not be completed');
        if (res?.needsDebitCard) {
          setConfirming(false);
          fetchStatus();
        }
      }
    } finally {
      setProcessing(false);
    }
  };

  const instantCents = status?.instantAvailableCents || 0;
  const pendingCents = status?.pendingCents || 0;
  const feeCents = status?.estimatedFeeCents || 0;
  const netCents = status?.netPayoutCents || 0;
  const canInstantPayout =
    Boolean(status?.payoutsEnabled) &&
    Boolean(status?.hasInstantDestination) &&
    instantCents >= 100 &&
    netCents > 0;

  return (
    <div
      style={{
        marginTop: compact ? '0' : '1rem',
        marginBottom: compact ? '1.75rem' : '0',
        padding: compact ? '1.25rem 1.35rem' : '1rem 1.1rem',
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(250, 204, 21, 0.3)',
        borderRadius: 'var(--radius-md)',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem',
          marginBottom: '0.75rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Zap size={17} color="#facc15" />
          <strong style={{ fontSize: '0.98rem', color: '#fff' }}>
            Instant Payout (Debit Card / Express)
          </strong>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <button
            type="button"
            onClick={fetchStatus}
            disabled={loading}
            className="btn btn-outline btn-sm"
            style={{ padding: '0.3rem 0.55rem', fontSize: '0.75rem' }}
            title="Refresh live Stripe balance"
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleOpenExpressDashboard}
            disabled={openingExpress}
            className="btn btn-outline btn-sm"
            style={{ padding: '0.3rem 0.65rem', fontSize: '0.75rem' }}
          >
            <ExternalLink size={13} />
            <span>{openingExpress ? 'Opening...' : 'Stripe Express'}</span>
          </button>
        </div>
      </div>

      {/* Balance Summary Row */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '0.75rem',
          marginBottom: '0.85rem',
        }}
      >
        <div
          style={{
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: 'var(--radius-sm)',
            padding: '0.65rem 0.85rem',
          }}
        >
          <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', display: 'block', textTransform: 'uppercase' }}>
            Instant Available
          </span>
          <strong style={{ fontSize: '1.2rem', color: instantCents >= 100 ? '#facc15' : '#94a3b8' }}>
            {loading && !status ? '...' : formatCents(instantCents)}
          </strong>
        </div>

        <div
          style={{
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: 'var(--radius-sm)',
            padding: '0.65rem 0.85rem',
          }}
        >
          <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', display: 'block', textTransform: 'uppercase' }}>
            Pending / Clearing
          </span>
          <strong style={{ fontSize: '1.2rem', color: '#cbd5e1' }}>
            {loading && !status ? '...' : formatCents(pendingCents)}
          </strong>
        </div>

        <div
          style={{
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: 'var(--radius-sm)',
            padding: '0.65rem 0.85rem',
          }}
        >
          <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', display: 'block', textTransform: 'uppercase' }}>
            Instant Destination
          </span>
          <strong style={{ fontSize: '0.88rem', color: status?.hasInstantDestination ? '#34d399' : '#fbbf24' }}>
            {loading && !status
              ? 'Checking...'
              : status?.hasInstantDestination
                ? status.instantDestinationLabel
                : 'Debit card needed'}
          </strong>
        </div>
      </div>

      {/* Last Instant Payout Receipt Banner */}
      {lastPayout && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.65rem 0.85rem',
            marginBottom: '0.85rem',
            background: 'rgba(16, 185, 129, 0.14)',
            border: '1px solid rgba(16, 185, 129, 0.35)',
            borderRadius: 'var(--radius-sm)',
            fontSize: '0.82rem',
            color: '#6ee7b7',
          }}
        >
          <CheckCircle2 size={16} />
          <span>
            Sent <strong>{formatCents(lastPayout.netPayoutCents)}</strong> to{' '}
            <strong>{lastPayout.destinationLabel}</strong> (Stripe Express fee:{' '}
            {formatCents(lastPayout.feeCents)} deducted from band earnings).
          </span>
        </div>
      )}

      {/* Action / Confirmation Area */}
      {status && !status.hasInstantDestination ? (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.75rem',
            padding: '0.75rem',
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.3)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', color: '#fcd34d', flex: 1, minWidth: '210px' }}>
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>
              Link a US debit card in Stripe Express to enable 24/7 Instant Payouts (standard 2-day bank deposits stay free).
            </span>
          </div>
          <button
            type="button"
            onClick={handleOpenExpressDashboard}
            disabled={openingExpress}
            className="btn btn-sm"
            style={{
              background: '#f59e0b',
              color: '#0f172a',
              fontWeight: 700,
              border: 'none',
            }}
          >
            <CreditCard size={14} />
            <span>{openingExpress ? 'Opening...' : 'Add Debit Card in Stripe Express'}</span>
          </button>
        </div>
      ) : confirming ? (
        <div
          style={{
            padding: '0.85rem',
            background: 'rgba(250, 204, 21, 0.08)',
            border: '1px solid rgba(250, 204, 21, 0.35)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          <div style={{ fontSize: '0.84rem', color: '#e2e8f0', marginBottom: '0.65rem', lineHeight: 1.5 }}>
            <div>
              Available Balance: <strong>{formatCents(instantCents)}</strong>
            </div>
            <div>
              Stripe Express Instant Fee (1.5%, min $0.50 — paid from band earnings):{' '}
              <strong style={{ color: '#fbbf24' }}>-{formatCents(feeCents)}</strong>
            </div>
            <div>
              Net Sent to {status?.instantDestinationLabel}:{' '}
              <strong style={{ color: '#34d399', fontSize: '0.95rem' }}>{formatCents(netCents)}</strong>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={processing}
              onClick={handleConfirmInstantPayout}
              className="btn btn-sm"
              style={{
                background: 'linear-gradient(135deg, #facc15, #f59e0b)',
                color: '#0f172a',
                fontWeight: 800,
                border: 'none',
              }}
            >
              <Zap size={14} />
              <span>{processing ? 'Sending Instant Payout...' : `Confirm Instant Payout (${formatCents(netCents)})`}</span>
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={() => setConfirming(false)}
              className="btn btn-outline btn-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
          <span style={{ fontSize: '0.76rem', color: 'var(--text-dim)', flex: 1, minWidth: '220px', lineHeight: 1.45 }}>
            Stripe Express Instant Payout fee (1.5%, min $0.50) is paid from your band earnings, not Requestly. Standard 2-day bank deposits are free.
          </span>
          <button
            type="button"
            disabled={!canInstantPayout || loading}
            onClick={() => setConfirming(true)}
            className="btn btn-sm"
            style={{
              background: canInstantPayout ? 'linear-gradient(135deg, #facc15, #f59e0b)' : 'rgba(255,255,255,0.08)',
              color: canInstantPayout ? '#0f172a' : '#64748b',
              fontWeight: 800,
              border: 'none',
              cursor: canInstantPayout ? 'pointer' : 'not-allowed',
            }}
          >
            <Zap size={14} />
            <span>
              {canInstantPayout
                ? `Instant Payout (${formatCents(netCents)} net)`
                : instantCents < 100
                  ? 'No Instant Funds Ready'
                  : 'Instant Payout Unavailable'}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
