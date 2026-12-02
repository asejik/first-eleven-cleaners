import { useState } from 'react';
import { CalendarCheck, CalendarDays, Info, Repeat, ShieldCheck, Sunrise, Sunset, Timer, TriangleAlert, Truck, Zap } from 'lucide-react';
import { Card, Input, Badge, Button, Icon } from '@/components/ui';
import type { ZoneConfig } from '@/lib/constants';
import { texasDate } from '@/lib/texas-time';
import { isExpressPickupDay, isSaturdayPickup, SATURDAY_PICKUP_NOTICE } from '@/lib/schedule';
import { dispatchThresholdMessage, type ExtendedReachQuote } from '@/lib/coverage';
import Link from 'next/link';
import { routineAgreementText, weekdayName, ROUTINE_PATH } from '@/lib/routine';
import styles from '@/app/book/page.module.css';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

function getNextValidRouteDate(baseDate: Date, routeDays: string[]): Date {
  const d = new Date(baseDate);
  for (let i = 0; i < 14; i++) {
    const dayName = DAY_NAMES[d.getDay()];
    if (routeDays.includes(dayName)) {
      return d;
    }
    d.setDate(d.getDate() + 1);
  }
  return d;
}

interface StepScheduleProps {
  expressTier: 'standard' | 'express_24hr';
  handleSelectTier: (tier: 'standard' | 'express_24hr') => void;
  pickupDate: string;
  setPickupDate: (val: string) => void;
  pickupWindow: 'morning' | 'evening';
  setPickupWindow: (val: 'morning' | 'evening') => void;
  frequency: 'one_time' | 'weekly' | 'biweekly';
  setFrequency: (val: 'one_time' | 'weekly' | 'biweekly') => void;
  routineTermsAccepted: boolean;
  setRoutineTermsAccepted: (val: boolean) => void;
  /** Already in the Routine: this is an extra one-time pickup */
  isRoutineMember: boolean;
  slotData: { is_available?: boolean; reason?: string; slots?: Array<{ window: string; is_available: boolean }> } | undefined;
  getMinPickupDate: (tier?: 'standard' | 'express_24hr') => string;
  /** The last date open for booking: 14 days ahead, a Founding member 15 (client 2026-10-11) */
  maxPickupDate: string;
  formatDisplayDate: (dateStr: string) => string;
  formatLocalDate: (d: Date) => string;
  getEstimatedDeliveryDate: (pickupDateStr: string, tier?: 'standard' | 'express_24hr', hasAlterations?: boolean) => string;
  /** Alterations in the order: 3-5 business days, returns together, no Express (Parts B-D) */
  hasAlterations?: boolean;
  onToast: (toast: { type: 'warning' | 'info' | 'error' | 'success'; title: string; message: string }) => void;
  hasExcludedGarments?: boolean;
  isExpressCapacityFull?: boolean;
  nextAvailableExpressDate?: string;
  detectedZone?: ZoneConfig | null;
  /** Zones with set route days pick from these dates (Zone 3/4 route days, Zone 5 runs; client 8B-8C) */
  routeDates?: string[] | null;
  /** Zone 5: the runs with the neighbors booked on each */
  extendedReach?: ExtendedReachQuote | null;
  /** The 24-Hour Express switch (off until the plant confirms, client 8E) */
  expressEnabled?: boolean;
  isValid: boolean;
  onBack: () => void;
  onContinue: () => void;
}

export function StepSchedule({
  expressTier,
  handleSelectTier,
  pickupDate,
  setPickupDate,
  pickupWindow,
  setPickupWindow,
  frequency,
  setFrequency,
  routineTermsAccepted,
  setRoutineTermsAccepted,
  isRoutineMember,
  slotData,
  getMinPickupDate,
  maxPickupDate,
  formatDisplayDate,
  formatLocalDate,
  getEstimatedDeliveryDate,
  onToast,
  hasExcludedGarments = false,
  hasAlterations = false,
  isExpressCapacityFull = false,
  nextAvailableExpressDate = 'the next business day',
  detectedZone,
  routeDates = null,
  extendedReach = null,
  expressEnabled = false,
  isValid,
  onBack,
  onContinue,
}: StepScheduleProps) {
  const isExpressDay = Boolean(pickupDate) && isExpressPickupDay(pickupDate);
  const runFor = (date: string) => extendedReach?.runs.find((r) => r.date === date);
  const selectedRun = runFor(pickupDate);
  // Daily zones show the chosen window with a "Change" link (client 2026-12-02); route-day zones
  // always list their dates
  const [changing, setChanging] = useState(false);
  const slots = slotData?.slots ?? [];
  const windowOpen = (id: string) => slots.find((s) => s.window === id)?.is_available !== false;
  const showPickers = changing || Boolean(routeDates?.length) || expressTier !== 'standard' || !windowOpen(pickupWindow);
  const isToday = pickupDate === texasDate();
  return (
    <Card variant="bordered" padding="lg" className={styles.flowCard}>
      <h1 className={styles.cardTitle}>When Should We Pick Up?</h1>
      <p className={styles.cardSubtitle}>
        {detectedZone?.name || 'Dallas-Fort Worth'} · {detectedZone?.routeScheduleLabel || 'Daily Plant Routes'}
      </p>

      <div className={styles.scheduleBox}>
        {pickupDate && windowOpen(pickupWindow) && (
          <p role="status" style={{ margin: '0 0 var(--space-3)', fontSize: 'var(--text-lg)', color: 'var(--color-navy)' }}>
            <strong>
              We&apos;ll pick up {isToday ? 'today' : formatDisplayDate(pickupDate)}, {pickupWindow === 'morning' ? '7:30 to 10 AM' : '5 to 8 PM'}
            </strong>{' '}
            {!showPickers && (
              <button type="button" onClick={() => setChanging(true)} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--color-gold-text)', textDecoration: 'underline', cursor: 'pointer', font: 'inherit', fontSize: 'var(--text-sm)' }}>
                Change
              </button>
            )}
          </p>
        )}

        {!showPickers ? null : routeDates && routeDates.length > 0 ? (
          <div className={styles.windowSelection}>
            <span className={styles.fieldLabel} id="route-date-label">
              Pickup Date ({detectedZone?.id === 'zone_5' ? 'Extended Reach route days' : detectedZone?.routeScheduleLabel}):
            </span>
            <div className={styles.routeDateOptions} role="group" aria-labelledby="route-date-label">
              {routeDates.map((date) => {
                const run = runFor(date);
                return (
                  <button
                    key={date}
                    type="button"
                    className={`${styles.windowCard} ${pickupDate === date ? styles.selectedWindow : ''}`}
                    onClick={() => setPickupDate(date)}
                    aria-pressed={pickupDate === date}
                  >
                    <strong>{formatDisplayDate(date)}</strong>
                    {run && <span>{run.dispatched ? 'Route confirmed' : `${Math.min(run.booked, run.threshold)} of ${run.threshold} booked`}</span>}
                  </button>
                );
              })}
            </div>
            {selectedRun && (
              <p className={styles.expressNote} style={{ marginTop: 'var(--space-2)' }}>
                <Icon icon={Truck} /> {selectedRun.dispatched
                  ? 'This route is confirmed and will run.'
                  : `${dispatchThresholdMessage(selectedRun.booked, selectedRun.threshold)} If it doesn't fill, your pickup moves to the next route and we'll tell you.`}
                {extendedReach && ` ${extendedReach.turnaround}`}
              </p>
            )}
          </div>
        ) : (
        <Input
          label="Pickup Date"
          type="date"
          value={pickupDate}
          min={getMinPickupDate(expressTier)}
          max={maxPickupDate}
          onChange={(e) => {
            const val = e.target.value;
            const minVal = getMinPickupDate(expressTier);
            if (!val) return;
            if (val < minVal) {
              setPickupDate(minVal);
              onToast({
                type: 'warning',
                title: 'Date Not Open',
                message: `The earliest pickup available is ${formatDisplayDate(minVal)}.`,
              });
              return;
            }
            if (val > maxPickupDate) {
              setPickupDate(maxPickupDate);
              onToast({
                type: 'warning',
                title: 'Booking Window',
                message: `Pickups open for booking up to two weeks ahead. The latest date you can choose today is ${formatDisplayDate(maxPickupDate)}.`,
              });
              return;
            }
            const [y, m, d] = val.split('-').map(Number);
            const chosenDate = new Date(y, m - 1, d);
            const chosenDayName = DAY_NAMES[chosenDate.getDay()];

            // Check if day matches zone's scheduled route days
            if (detectedZone && !(detectedZone.routeDays as readonly string[]).includes(chosenDayName)) {
              const nextValid = getNextValidRouteDate(chosenDate, detectedZone.routeDays);
              const nextValidStr = formatLocalDate(nextValid);
              setPickupDate(nextValidStr);
              onToast({
                type: 'warning',
                title: `${detectedZone.name} Route Schedule`,
                message: `${detectedZone.name} routes run on ${detectedZone.routeScheduleLabel}. We've moved your pickup to the next available route day: ${formatDisplayDate(nextValidStr)}.`,
              });
              return;
            }
            setPickupDate(val);
          }}
          helperText={
            expressTier === 'standard'
              ? `${detectedZone?.name || 'DFW'}: ${detectedZone?.routeScheduleLabel || 'Daily Routes'}. Earliest pickup is ${formatDisplayDate(getMinPickupDate('standard'))}.`
              : `24-Hour Express: Tomorrow morning pickup unlocked (${formatDisplayDate(getMinPickupDate('express_24hr'))}).`
          }
          required
        />
        )}

        {/* Real-time Turnaround & Delivery Timeline Card */}
        {pickupDate && (
          <div style={{
            background: expressTier === 'express_24hr' ? 'rgba(201, 161, 74, 0.14)' : 'rgba(201, 161, 74, 0.08)',
            border: expressTier === 'express_24hr' ? '2px solid var(--color-gold)' : '1px solid rgba(201, 161, 74, 0.3)',
            borderRadius: 'var(--radius-lg)',
            padding: '14px 18px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            marginBottom: 'var(--space-4)',
          }}>
            <div>
              <span style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-gold-text)', fontWeight: 'bold', display: 'block' }}>
                {expressTier === 'express_24hr' ? '24-Hour Express Guarantee Timeline' : 'Match-Ready Guarantee Timeline'}
              </span>
              <strong style={{ fontSize: '14px', color: 'var(--color-navy)', display: 'block', marginTop: '2px' }}>
                Pickup: {formatDisplayDate(pickupDate)} ({pickupWindow === 'morning' ? 'Morning 7:30–10 AM' : 'Evening 5–8 PM'}) → Delivery: {getEstimatedDeliveryDate(pickupDate, expressTier, hasAlterations)} ({expressTier === 'express_24hr' ? 'Morning 7:30–10 AM' : (pickupWindow === 'morning' ? 'Morning' : 'Evening')})
              </strong>
              {hasAlterations && (
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)', display: 'block', marginTop: '2px' }}>
                  Alterations take 3–5 business days. Your whole order returns together on {getEstimatedDeliveryDate(pickupDate, expressTier, true)}.
                </span>
              )}
              {isSaturdayPickup(pickupDate) && (
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)', display: 'block', marginTop: '2px' }}>
                  {SATURDAY_PICKUP_NOTICE} Our plant runs Monday to Friday.
                </span>
              )}
            </div>
            <Badge variant={expressTier === 'express_24hr' ? 'gold' : 'success'}>
              <Icon icon={ShieldCheck} /> {expressTier === 'express_24hr' ? 'Match-Ready Tomorrow' : 'Match-Ready in 2 Business Days'}
            </Badge>
          </div>
        )}

        {slotData?.is_available === false && (
          <div className={styles.blackoutAlert}>
            <Icon icon={TriangleAlert} /> {slotData.reason || 'No pickups available on this date. Please choose another day.'}
          </div>
        )}

        {showPickers && (
        <div className={styles.windowSelection}>
          <label className={styles.fieldLabel}>Select Pickup Window:</label>
          <div className={styles.windowOptions}>
            <button
              type="button"
              className={`${styles.windowCard} ${pickupWindow === 'morning' ? styles.selectedWindow : ''}`}
              onClick={() => setPickupWindow('morning')}
              disabled={!windowOpen('morning')}
              aria-pressed={pickupWindow === 'morning'}
            >
              <span className={styles.winIcon}><Icon icon={Sunrise} size={22} /></span>
              <strong>Morning Window</strong>
              <span>7:30 AM – 10:00 AM</span>
            </button>
            <button
              type="button"
              className={`${styles.windowCard} ${pickupWindow === 'evening' ? styles.selectedWindow : ''}`}
              onClick={() => setPickupWindow('evening')}
              aria-pressed={pickupWindow === 'evening'}
              disabled={expressTier === 'express_24hr' || !windowOpen('evening')}
              title={expressTier === 'express_24hr' ? '24-Hour Express is a morning pickup' : undefined}
            >
              <span className={styles.winIcon}><Icon icon={Sunset} size={22} /></span>
              <strong>Evening Window</strong>
              <span>5:00 PM – 8:00 PM</span>
            </button>
          </div>
        </div>
        )}

        {/* One-time, or join the Routine: a standing pickup (client 2026-10-08) */}
        {isRoutineMember ? (
          <div className={styles.expressOptionBox} style={{ marginBottom: 'var(--space-4)' }}>
            <p style={{ margin: 0, fontSize: 'var(--text-sm)' }}>
              <Icon icon={Repeat} /> You&apos;re in the Routine, so this is an extra one-time pickup.{' '}
              <Link href={ROUTINE_PATH}>Manage your Routine</Link>
            </p>
          </div>
        ) : (
        <div className={styles.expressOptionBox} style={{ marginBottom: 'var(--space-4)' }}>
          <div className={styles.expressHeader}>
            <label className={styles.fieldLabel} style={{ marginBottom: 0 }}>
              <Icon icon={Repeat} /> One-time or the Routine:
            </label>
            <Badge variant="success">Skip, Pause or Cancel Anytime</Badge>
          </div>
          <div className={styles.expressTierOptions}>
            <button
              type="button"
              className={`${styles.tierCard} ${frequency === 'one_time' ? styles.selectedTier : ''}`}
              onClick={() => setFrequency('one_time')}
              aria-pressed={frequency === 'one_time'}
            >
              <span className={styles.tierTitle}><Icon icon={CalendarCheck} /> One-Time</span>
              <span className={styles.tierBadge}>Standard</span>
              <span className={styles.tierDesc}>Single scheduled pickup</span>
            </button>
            <button
              type="button"
              className={`${styles.tierCard} ${frequency === 'weekly' ? styles.selectedTier : ''}`}
              onClick={() => setFrequency('weekly')}
              aria-pressed={frequency === 'weekly'}
            >
              <span className={styles.tierTitle}><Icon icon={Zap} /> Weekly Routine</span>
              <span className={styles.tierBadge}>Save 10%</span>
              <span className={styles.tierDesc}>A standing pickup every week</span>
            </button>
            <button
              type="button"
              className={`${styles.tierCard} ${frequency === 'biweekly' ? styles.selectedTier : ''}`}
              onClick={() => setFrequency('biweekly')}
              aria-pressed={frequency === 'biweekly'}
            >
              <span className={styles.tierTitle}><Icon icon={CalendarDays} /> Bi-Weekly Routine</span>
              <span className={styles.tierBadge}>Save 5%</span>
              <span className={styles.tierDesc}>A standing pickup every 2 weeks</span>
            </button>
          </div>
          {frequency !== 'one_time' && (
            <label className={styles.routineTerms}>
              <input
                type="checkbox"
                checked={routineTermsAccepted}
                onChange={(e) => setRoutineTermsAccepted(e.target.checked)}
              />
              <span>
                {routineAgreementText({ cadence: frequency, day: pickupDate ? weekdayName(pickupDate) : 'your pickup day', window: pickupWindow })}{' '}
                <strong>I agree to join the Routine on these terms.</strong>
              </span>
            </label>
          )}
        </div>
        )}

        {/* Express Tier Turnaround Speed Selector:
            Offered ONLY in Express-eligible zones (Zone 1 & 2), on Monday-Thursday morning windows. */}
        {!detectedZone?.expressEligible && (!expressEnabled || detectedZone?.id === 'zone_5') ? (
          <div style={{
            background: '#f8fafc',
            border: '1px solid #cbd5e1',
            borderLeft: '4px solid #64748b',
            padding: '12px 16px',
            borderRadius: 'var(--radius-lg)',
            marginTop: 'var(--space-2)',
            fontSize: 'var(--text-xs)',
            color: '#334155',
          }}>
            {detectedZone?.id === 'zone_5' ? (
              <><strong><Icon icon={Timer} /> {extendedReach?.turnaround || 'Extended Reach: back on the next run.'}</strong> 24-Hour Express isn&apos;t offered beyond the Metroplex.</>
            ) : (
              <><strong><Icon icon={Timer} /> Standard Care: 2 Business Days.</strong> 24-Hour Express is coming soon. Every pickup is match-ready 2 business days after pickup.</>
            )}
          </div>
        ) : !detectedZone?.expressEligible ? (
          <div style={{
            background: '#f8fafc',
            border: '1px solid #cbd5e1',
            borderLeft: '4px solid #64748b',
            padding: '12px 16px',
            borderRadius: 'var(--radius-lg)',
            marginTop: 'var(--space-2)',
            fontSize: 'var(--text-xs)',
            color: '#334155',
          }}>
            <strong><Icon icon={Timer} /> Standard Care for {detectedZone?.name || 'Your Area'}:</strong> 24-Hour Express is not offered in this zone to protect route consistency and logistics. Your order is delivered on your next route day once the plant has it ready; the date is shown below.
          </div>
        ) : pickupWindow === 'morning' && isExpressDay ? (
          <div className={styles.expressOptionBox}>
            <div className={styles.expressHeader}>
              <label className={styles.fieldLabel} style={{ marginBottom: 0 }}>
                <Icon icon={Zap} /> Turnaround Speed &amp; Processing:
              </label>
              <Badge variant={expressTier === 'express_24hr' ? 'gold' : 'info'}>
                {expressTier === 'express_24hr'
                  ? '24-Hour Express (+50%)'
                  : 'Standard: 2 Business Days (Included)'}
              </Badge>
            </div>
            <div className={styles.expressTierOptions}>
              <button
                type="button"
                className={`${styles.tierCard} ${expressTier === 'standard' ? styles.selectedTier : ''}`}
                onClick={() => handleSelectTier('standard')}
                aria-pressed={expressTier === 'standard'}
              >
                <span className={styles.tierTitle}>Standard</span>
                <span className={styles.tierBadge}>Included</span>
                <span className={styles.tierDesc}>Match-ready in 2 business days</span>
              </button>
              <button
                type="button"
                className={`${styles.tierCard} ${expressTier === 'express_24hr' ? styles.selectedTier : ''}`}
                onClick={() => {
                  if (!hasExcludedGarments && !isExpressCapacityFull) {
                    handleSelectTier('express_24hr');
                  }
                }}
                disabled={hasExcludedGarments || isExpressCapacityFull}
                aria-pressed={expressTier === 'express_24hr'}
                style={hasExcludedGarments || isExpressCapacityFull ? { opacity: 0.55, cursor: 'not-allowed' } : {}}
              >
                <span className={styles.tierTitle}><Icon icon={Zap} /> 24-Hr Express</span>
                <span className={styles.tierBadge}>+50%</span>
                <span className={styles.tierDesc}>Match-Ready Tomorrow Morning</span>
              </button>
            </div>

            {hasExcludedGarments && (
              <div style={{ marginTop: 'var(--space-2)', fontSize: 'var(--text-xs)', color: '#92400E', background: '#FEF3C7', borderLeft: '3px solid #D97706', padding: '8px 12px', borderRadius: 'var(--radius-md)' }}>
                {hasAlterations
                  ? "24-Hour Express and alterations can't share an order. Book the alterations as a separate order to use Express."
                  : "Specialty items need our full care timeline. Express isn't available for this order."}
              </div>
            )}

            {isExpressCapacityFull && !hasExcludedGarments && (
              <div style={{ marginTop: 'var(--space-2)', fontSize: 'var(--text-xs)', color: 'var(--color-navy)', background: 'rgba(201, 161, 74, 0.15)', borderLeft: '3px solid var(--color-gold)', padding: '8px 12px', borderRadius: 'var(--radius-md)' }}>
                Express is full for tomorrow — next available: {nextAvailableExpressDate}.
              </div>
            )}

            {!hasExcludedGarments && !isExpressCapacityFull && (
              <p className={styles.expressNote} style={{ marginTop: 'var(--space-2)' }}>
                {expressTier === 'express_24hr'
                  ? 'On-Time Guarantee: Miss the 10:00 AM delivery window, and the Express fee refunds itself automatically.'
                  : 'All orders include contactless porch pickup/delivery with photo-verified chain of custody.'}
              </p>
            )}
          </div>
        ) : (
          <div style={{ background: 'var(--color-cream)', padding: '12px 16px', borderRadius: 'var(--radius-lg)', marginTop: 'var(--space-2)', fontSize: 'var(--text-xs)', color: 'var(--color-gray-600)' }}>
            <Icon icon={Info} /> Standard care (2 business days) applies. 24-Hour Express is offered on Monday to Thursday morning pickup windows.
          </div>
        )}
      </div>

      <div className={styles.buttonSplit}>
        <Button variant="outline" onClick={onBack}>
          ← Back
        </Button>
        <Button
          variant="primary"
          size="lg"
          onClick={onContinue}
          disabled={!isValid}
        >
          Review Order & Pricing →
        </Button>
      </div>
    </Card>
  );
}
