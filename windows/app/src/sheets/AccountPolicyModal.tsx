import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Modal } from '../components/Modal';
import { useApp } from '../context/AppContext';
import { backendRequest } from '../lib/tauri';
import {
  monitoredScopeChoices,
  monitoredScopeSubtitle,
  normalizeMonitoredAlias,
} from '../lib/quota';

export function AccountPolicyModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const {
    t,
    locale,
    accounts,
    activeAccountId,
    autoSwitchConfig,
    fetchAutoSwitch,
    showToast,
    maskText,
  } = useApp();
  const [strategy, setStrategy] = useState('priority');
  const [monitoredModel, setMonitoredModel] = useState('all');
  const [reserve, setReserve] = useState('10');
  const [candidateMin, setCandidateMin] = useState('30');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const prevOpenRef = useRef(false);
  const initialRawMonitoredRef = useRef('');
  const userChangedMonitoredRef = useRef(false);

  const activeAccount =
    accounts.find((a) => a.id === activeAccountId) ?? accounts[0] ?? null;

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      const rawMonitored = (autoSwitchConfig.monitored_model ?? '').trim();
      initialRawMonitoredRef.current = rawMonitored;
      userChangedMonitoredRef.current = false;
      setStrategy(autoSwitchConfig.strategy || 'priority');
      setMonitoredModel(normalizeMonitoredAlias(rawMonitored));
      setReserve(String(autoSwitchConfig.reserve_percentage ?? 10));
      setCandidateMin(String(autoSwitchConfig.candidate_min_percentage ?? 30));
      setError('');
    }
    prevOpenRef.current = open;
  }, [open, autoSwitchConfig]);

  const choices = monitoredScopeChoices(
    locale,
    activeAccount,
    initialRawMonitoredRef.current,
  );

  const handleSave = async () => {
    if (saving) return;
    const low = Number.parseInt(reserve.trim(), 10);
    if (!Number.isInteger(low) || low < 1 || low > 98) {
      setError(t('policy.error.reserve_range'));
      return;
    }
    const min = Number.parseInt(candidateMin.trim(), 10);
    if (!Number.isInteger(min) || min < 2 || min > 100) {
      setError(t('policy.error.candidate_range'));
      return;
    }
    if (min <= low) {
      setError(t('policy.error.candidate_le_reserve'));
      return;
    }
    setError('');
    setSaving(true);
    try {
      const effectiveMonitored =
        !userChangedMonitoredRef.current && initialRawMonitoredRef.current
          ? initialRawMonitoredRef.current
          : monitoredModel;
      await backendRequest({
        command: 'auto_switch_set',
        config: {
          reserve_percentage: low,
          candidate_min_percentage: min,
          strategy,
          monitored_model: effectiveMonitored,
        },
      });
      await fetchAutoSwitch();
      showToast(t('common.save'));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      maxWidth={520}
      ariaLabelledBy="gb-policy-modal-title"
    >
      <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            className="gb-icon-badge"
            style={{
              width: 32,
              height: 32,
              background: 'var(--blue-soft)',
              border: '0.5px solid var(--blue-border)',
              color: 'var(--blue)',
            }}
          >
            <RefreshCw size={15} />
          </div>
          <h3 id="gb-policy-modal-title" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
            {t('policy.title')}
          </h3>
        </div>

        <div className="gb-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>{t('policy.row.strategy.title')}</div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                {t('policy.row.strategy.sub')}
              </div>
            </div>
            <select
              className="gb-select"
              style={{ width: 176 }}
              aria-label={t('policy.strategy.a11y')}
              disabled={saving}
              value={strategy}
              onChange={(e) => setStrategy(e.target.value)}
            >
              <option value="priority">{t('policy.strategy.priority')}</option>
              <option value="round_robin">{t('policy.strategy.round_robin')}</option>
            </select>
          </div>

          <div className="gb-divider" />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>{t('policy.row.monitored.title')}</div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                {monitoredScopeSubtitle(monitoredModel, locale, activeAccount)}
              </div>
            </div>
            <select
              className="gb-select"
              style={{ width: 176 }}
              aria-label={t('policy.model.a11y')}
              disabled={saving}
              value={monitoredModel}
              onChange={(e) => {
                userChangedMonitoredRef.current = true;
                setMonitoredModel(e.target.value);
              }}
            >
              {choices.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.title}
                </option>
              ))}
            </select>
          </div>

          <div className="gb-divider" />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>{t('policy.row.reserve.title')}</div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                {t('policy.row.reserve.sub')}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="number"
                min={1}
                max={98}
                className="gb-input tabular"
                style={{ width: 68, textAlign: 'center' }}
                aria-label={t('policy.reserve.a11y')}
                disabled={saving}
                value={reserve}
                onChange={(e) => setReserve(e.target.value)}
              />
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>%</span>
            </div>
          </div>

          <div className="gb-divider" />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>{t('policy.row.candidate.title')}</div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                {t('policy.row.candidate.sub')}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="number"
                min={2}
                max={100}
                className="gb-input tabular"
                style={{ width: 68, textAlign: 'center' }}
                aria-label={t('policy.candidate.a11y')}
                disabled={saving}
                value={candidateMin}
                onChange={(e) => setCandidateMin(e.target.value)}
              />
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>%</span>
            </div>
          </div>
        </div>

        <div className="gb-divider" />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ fontSize: 11.5, color: 'var(--danger)', flex: 1 }}>
            {error ? maskText(error) : ''}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="gb-btn" disabled={saving} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="gb-btn gb-btn-primary"
              disabled={saving}
              onClick={handleSave}
            >
              {t('common.save')}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
