'use client';

import { useEffect, useRef, useState } from 'react';
import type { FieldQueue } from '@/lib/field-queue';
import { addressIsUsable } from '@/lib/field-visits';
import { toE164 } from '@/lib/phone';
import {
  CONSENT_CHANNELS,
  CONSENT_SENTENCE,
  CONSENT_VERSION,
  FOLLOW_UP_CHANNELS,
  FOLLOW_UP_MAX_DAYS,
  PROSPECT_INTERESTS,
  followUpChannels,
} from '@/lib/sales-prospects';
import { addDaysToDate, texasDate } from '@/lib/texas-time';
import styles from './field.module.css';

/** Where the prospect was met: filled in from the visit just recorded, if any. */
export interface ProspectStart {
  visitClientId: string | null;
  street: string;
  unit: string;
  zip: string;
}

/**
 * New prospect (docs/phase-2/screens.md, consent-and-privacy.md, AT-3): name, a mobile number or
 * an email, what they're interested in, one consent box per channel (unticked), and an optional
 * follow-up on a channel they agreed to. Saved through the weak-signal queue; the server's answer
 * ("Already a First Eleven customer", for one) is shown by the field app when it arrives.
 */
export function NewProspect({ queue, start, onDone, onBook }: { queue: FieldQueue | null; start: ProspectStart; onDone: () => void; onBook: (prospect: { clientId: string; name: string }) => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [street, setStreet] = useState(start.street);
  const [unit, setUnit] = useState(start.unit);
  const [zip, setZip] = useState(start.zip);
  const [interests, setInterests] = useState<string[]>([]);
  const [consent, setConsent] = useState({ phone: false, email: false });
  const [followDate, setFollowDate] = useState('');
  const [followChannel, setFollowChannel] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  // Left for another tab while saving: "book with them" must not open over what's shown there
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const today = texasDate();
  const phoneE164 = phone.trim() ? toE164(phone) : null;
  const emailOk = !email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const zip5 = zip.replace(/\D/g, '').slice(0, 5);
  const hasAddress = Boolean(street.trim());
  const addressOk = !hasAddress || (zip5.length === 5 && addressIsUsable({ street, unit, zip: zip5 }));
  const channels = followUpChannels({ phone: phoneE164, email: email.trim() || null, street: hasAddress ? street : null, consent });
  const channel = channels.includes(followChannel as never) ? followChannel : '';

  const problems = [
    name.trim().length < 2 && 'Add their name.',
    !phone.trim() && !email.trim() && 'Add a mobile number or an email.',
    phone.trim() && !phoneE164 && 'That mobile number doesn’t look right.',
    !emailOk && 'That email doesn’t look right.',
    !addressOk && 'Add the house number, street and ZIP, or leave the address blank.',
    followDate && !channel && 'Choose how to follow up, or clear the date.',
  ].filter(Boolean) as string[];

  // The tick is for the number or email they gave: changing it afterwards needs a new tick
  const editContact = (key: 'phone' | 'email', value: string) => {
    (key === 'phone' ? setPhone : setEmail)(value);
    setConsent((c) => ({ ...c, [key]: false }));
  };

  const save = async (thenBook = false) => {
    if (!queue || problems.length || saving) return;
    setSaving(true);
    const item = {
      client_id: crypto.randomUUID(),
      kind: 'prospect' as const,
      label: name.trim(),
      payload: {
        full_name: name.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        street: hasAddress ? street.trim() : null,
        unit: hasAddress ? unit.trim() || null : null,
        zip: hasAddress ? zip5 : null,
        interest: interests.length ? interests : null,
        consent: { phone: consent.phone && Boolean(phoneE164), email: consent.email && Boolean(email.trim()) },
        consent_version: CONSENT_VERSION,
        follow_up: followDate && channel ? { date: followDate, channel } : null,
        visit_client_id: start.visitClientId,
        source: 'door',
        recorded_at: new Date().toISOString(),
      },
      queued_at: new Date().toISOString(),
    };
    setSaved(`Saved: ${item.label}. It’ll be sent when there’s signal.`);
    setName('');
    setPhone('');
    setEmail('');
    setInterests([]);
    setConsent({ phone: false, email: false });
    setFollowDate('');
    setFollowChannel('');
    const adding = queue.add(item);
    try {
      // Booking with them needs the prospect on the server first; on a slow signal, don't keep them waiting
      await (thenBook ? Promise.race([adding, new Promise((done) => setTimeout(done, 4000))]) : adding);
    } finally {
      setSaving(false);
    }
    if (thenBook && onScreen.current) onBook({ clientId: item.client_id, name: item.label });
  };

  return (
    <section className={styles.card} aria-labelledby="new-prospect">
      <h2 id="new-prospect">New prospect</h2>
      <label className={styles.field}>
        Name
        <input className={styles.input} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={120} />
      </label>
      <label className={styles.field}>
        Mobile
        <input className={styles.input} value={phone} onChange={(e) => editContact('phone', e.target.value)} inputMode="tel" autoComplete="off" maxLength={30} />
      </label>
      <label className={styles.field}>
        Email
        <input className={styles.input} value={email} onChange={(e) => editContact('email', e.target.value)} inputMode="email" autoComplete="off" maxLength={255} />
      </label>
      <div className={styles.fields}>
        <label className={styles.field}>
          House number and street
          <input className={styles.input} value={street} onChange={(e) => setStreet(e.target.value)} autoComplete="off" maxLength={200} />
        </label>
        <label className={styles.field}>
          Unit
          <input className={styles.input} value={unit} onChange={(e) => setUnit(e.target.value)} autoComplete="off" maxLength={40} />
        </label>
        <label className={styles.field}>
          ZIP
          <input className={styles.input} value={zip} onChange={(e) => setZip(e.target.value)} inputMode="numeric" autoComplete="off" maxLength={5} />
        </label>
      </div>
      <fieldset className={styles.interests}>
        <legend>Interested in (optional, tick all that apply)</legend>
        {PROSPECT_INTERESTS.map((i) => (
          <label key={i.key} className={styles.check}>
            <input
              type="checkbox"
              checked={interests.includes(i.key)}
              onChange={(e) => setInterests((list) => (e.target.checked ? [...list, i.key] : list.filter((k) => k !== i.key)))}
            />
            {i.label}
          </label>
        ))}
      </fieldset>

      <fieldset className={styles.consent}>
        <legend>Hand them the phone: they tick the boxes themselves</legend>
        <p className={styles.consentText}>{CONSENT_SENTENCE}</p>
        {CONSENT_CHANNELS.map((c) => {
          const reachable = c.key === 'phone' ? Boolean(phoneE164) : c.key === 'email' ? Boolean(email.trim()) && emailOk : false;
          const on = c.key === 'phone' ? consent.phone : c.key === 'email' ? consent.email : false;
          return (
            <label key={c.key} className={styles.check}>
              <input
                type="checkbox"
                checked={on && reachable}
                disabled={!c.available || !reachable}
                onChange={(e) => c.key !== 'sms' && setConsent({ ...consent, [c.key]: e.target.checked })}
              />
              {c.label}
              {!c.available && <span className={styles.muted}> (not yet)</span>}
            </label>
          );
        })}
        <p className={styles.muted}>Wording version {CONSENT_VERSION}. With no box ticked they can still be saved, but no call or email follow-up.</p>
      </fieldset>

      <div className={styles.fields}>
        <label className={styles.field}>
          Follow up on (optional)
          <input
            className={styles.input}
            type="date"
            value={followDate}
            min={today}
            max={addDaysToDate(today, FOLLOW_UP_MAX_DAYS)}
            onChange={(e) => setFollowDate(e.target.value)}
          />
        </label>
        <label className={styles.field}>
          By
          <select className={styles.input} value={channel} onChange={(e) => setFollowChannel(e.target.value)} disabled={channels.length === 0}>
            <option value="">{channels.length ? 'Choose' : 'No consent yet'}</option>
            {FOLLOW_UP_CHANNELS.filter((c) => channels.includes(c.key)).map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {problems.length > 0 && (name || phone || email) && <p className={styles.muted}>{problems[0]}</p>}
      <button type="button" className={styles.bigButton} disabled={!queue || problems.length > 0 || saving} onClick={() => void save()}>
        Save prospect
      </button>
      <button type="button" className={styles.secondaryButton} disabled={!queue || problems.length > 0 || saving} onClick={() => void save(true)}>
        Save and book with them
      </button>
      {saved && (
        <p className={styles.saved} role="status">
          {saved}
        </p>
      )}
      <button type="button" className={styles.linkButton} onClick={onDone}>
        Back to Record a visit
      </button>
    </section>
  );
}
