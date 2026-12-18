import Link from 'next/link';
import { MapPin, TriangleAlert, WashingMachine, Zap } from 'lucide-react';
import { Card, Input, Button, Icon } from '@/components/ui';
import { DRY_CLEAN_PRICES, ROUTES, catalogLineTotal, EXTENDED_REACH_LABEL, type ZoneConfig } from '@/lib/constants';
import type { ExtendedReachQuote } from '@/lib/coverage';
import { isSaturdayPickup, SATURDAY_PICKUP_NOTICE } from '@/lib/schedule';
import { draftToLine, instructionText, type AlterationDraft } from '@/lib/alterations';
import styles from '@/app/book/page.module.css';
import type { AppliedPromo } from '@/lib/promo';
import { RepCodeField } from './RepCodeField';
import { CARD_SHARER_HELP, CARD_SHARER_LABEL, INTRO_LABEL } from '@/lib/intro-offer';
import { ENV_FEE_LABEL, ENV_FEE_NOTE, FAILED_PICKUP_POLICY, SALES_TAX_LABEL } from '@/lib/published-prices';

/** "15%" for percentage codes, "$5.00" for fixed-dollar codes (P05 AR-02) */
function promoLabel(promo: AppliedPromo): string {
  return promo.discount_type === 'fixed' || promo.discount_type === 'referral' ? `$${promo.discount_value.toFixed(2)}` : `${promo.discount_value}%`;
}

interface StepReviewProps {
  street: string;
  unit: string;
  city: string;
  zip: string;
  pickupDate: string;
  pickupWindow: 'morning' | 'evening';
  expressTier: 'standard' | 'express_24hr';
  frequency?: 'one_time' | 'weekly' | 'biweekly';
  fullName: string;
  phone: string;
  serviceType: 'dry_clean' | 'wash_fold' | 'mixed';
  washFoldWeight: number;
  calculatedWashFold: number;
  dryCleanQuantities: Record<string, number>;
  /** Alteration lines with their fit instructions (Parts B-D) */
  alterationLines?: AlterationDraft[];
  expressMultiplier?: number;
  expressSurcharge: number;
  promoCodeInput: string;
  setPromoCodeInput: (val: string) => void;
  appliedPromo: AppliedPromo | null;
  handleApplyPromo: () => void;
  /** Why a pre-applied code was removed (e.g. a first-order code already used) */
  promoNotice?: string | null;
  /** Order two's automatic $10 off, when it applies (client 2026-10-14) */
  orderTwoDiscount?: number;
  /** A rep code's $15 off a first order (client 2026-12-18) */
  introDiscount?: number;
  /** A field rep's code, optional (client 2026-10-14) */
  repCode?: string;
  setRepCode?: (val: string) => void;
  /** "Who gave you this card?" once a rep code's $15 applies (client 2026-12-18) */
  showCardSharer?: boolean;
  cardSharerPhone?: string;
  setCardSharerPhone?: (val: string) => void;
  subtotal: number;
  discountAmount: number;
  discountPercent: number;
  frequencyDiscount?: number;
  promoDiscount?: number;
  total: number;
  environmentalFee?: number;
  salesTax?: number;
  finalTotal?: number;
  formatDisplayDate: (dateStr: string) => string;
  getEstimatedDeliveryDate: (pickupDateStr: string, tier?: 'standard' | 'express_24hr', hasAlterations?: boolean) => string;
  detectedZone?: ZoneConfig | null;
  zoneMinimumGap?: number;
  /** Zone 5: the Extended Reach fee as its own line (client 2026-10-07, 8C) */
  extendedReach?: ExtendedReachQuote | null;
  extendedReachFee?: number;
  isRoutine?: boolean;
  onJoinRoutine?: () => void;
  onBack: () => void;
  onContinue: () => void;
}

export function StepReview({
  street,
  unit,
  city,
  zip,
  pickupDate,
  pickupWindow,
  expressTier,
  frequency,
  fullName,
  phone,
  serviceType,
  washFoldWeight,
  calculatedWashFold,
  dryCleanQuantities,
  alterationLines = [],
  expressSurcharge,
  promoCodeInput,
  setPromoCodeInput,
  appliedPromo,
  handleApplyPromo,
  promoNotice = null,
  orderTwoDiscount = 0,
  introDiscount = 0,
  repCode = '',
  setRepCode,
  showCardSharer = false,
  cardSharerPhone = '',
  setCardSharerPhone,
  subtotal,
  discountAmount,
  discountPercent,
  frequencyDiscount = 0,
  promoDiscount = 0,
  total,
  environmentalFee,
  salesTax,
  finalTotal,
  formatDisplayDate,
  getEstimatedDeliveryDate,
  detectedZone,
  zoneMinimumGap = 0,
  extendedReach = null,
  extendedReachFee = 0,
  isRoutine = false,
  onJoinRoutine,
  onBack,
  onContinue,
}: StepReviewProps) {
  const isExpress24 = expressTier === 'express_24hr';
  // Free across the Metroplex; Zone 5 shows its delivery fee line instead
  const deliveryLine = (rowClass: string) =>
    extendedReach ? (
      <div className={rowClass}>
        <span>
          {EXTENDED_REACH_LABEL}
          {isRoutine && extendedReach.routineFee < extendedReach.fullFee && ' (Routine member)'}
        </span>
        <span>
          {isRoutine && extendedReach.routineFee < extendedReach.fullFee && <s style={{ marginRight: 6 }}>${extendedReach.fullFee.toFixed(2)}</s>}
          +${extendedReachFee.toFixed(2)}
        </span>
      </div>
    ) : (
      <div className={rowClass}>
        <span>Door-to-Door Delivery</span>
        <span className={styles.freeText}>FREE</span>
      </div>
    );
  return (
    <Card variant="bordered" padding="lg" className={styles.flowCard}>
      <h1 className={styles.cardTitle}>Review Your Order</h1>
      <p className={styles.cardSubtitle}>100% transparent pricing before any commitment.</p>

      <div className={styles.reviewSummary}>
        {/* Pickup info */}
        <div className={styles.summarySection}>
          <h2><Icon icon={MapPin} /> Pickup &amp; Delivery Schedule</h2>
          <p>
            <strong>Address:</strong> {street} {unit && `(${unit})`}, {city}, TX {zip}
          </p>
          <p>
            <strong>Pickup Date:</strong> {formatDisplayDate(pickupDate)} ({pickupWindow === 'morning' ? '7:30 - 10:00 AM' : '5:00 - 8:00 PM'})
          </p>
          <p>
            <strong>Guaranteed Delivery:</strong> {getEstimatedDeliveryDate(pickupDate, expressTier, alterationLines.length > 0)} ({isExpress24 ? 'Morning 7:30 - 10:00 AM' : (pickupWindow === 'morning' ? '7:30 - 10:00 AM' : '5:00 - 8:00 PM')})
          </p>
          {isSaturdayPickup(pickupDate) && <p>{SATURDAY_PICKUP_NOTICE}</p>}
          {alterationLines.length > 0 && (
            <p>Alterations take 3–5 business days. Your whole order returns together on {getEstimatedDeliveryDate(pickupDate, expressTier, true)}.</p>
          )}
          {isExpress24 && (
            <p style={{ color: 'var(--color-gold-text)', fontSize: 'var(--text-xs)', fontWeight: 'bold' }}>
              <Icon icon={Zap} /> 24-Hour Guarantee: Delivered by 10:00 AM or your Express surcharge is refunded automatically.
            </p>
          )}
          {frequency && frequency !== 'one_time' && (
            <p style={{ color: 'var(--color-green)' }}>
              <strong>Recurring Plan:</strong> {frequency === 'weekly' ? 'Weekly Recurring (10% Off Applied)' : 'Bi-Weekly Recurring (5% Off Applied)'}
            </p>
          )}
          <p>
            <strong>Contact:</strong> {fullName} ({phone})
          </p>
        </div>

        {/* Itemized breakdown */}
        <div className={styles.summarySection}>
          <h2><Icon icon={WashingMachine} /> Garment Breakdown</h2>
          {serviceType !== 'dry_clean' && (
            <div className={styles.summaryLine}>
              <span>Wash & Fold (~{washFoldWeight} lbs)</span>
              <span>${calculatedWashFold.toFixed(2)}</span>
            </div>
          )}
          {Object.entries(dryCleanQuantities).map(([k, q]) => (
            <div key={k} className={styles.summaryLine}>
              <span>
                {q}x {DRY_CLEAN_PRICES[k]?.label}
              </span>
              <span>
                {DRY_CLEAN_PRICES[k]?.fromPrice ? 'from ' : ''}${catalogLineTotal(k, q).toFixed(2)}
              </span>
            </div>
          ))}
          {alterationLines.map((line) => (
            <div key={line.uid} className={styles.summaryLine}>
              <span>
                {line.quantity}x {DRY_CLEAN_PRICES[line.garment_type]?.label}
                <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)' }}>
                  {instructionText(draftToLine(line).instruction)}
                </span>
              </span>
              <span>
                {DRY_CLEAN_PRICES[line.garment_type]?.fromPrice ? 'from ' : ''}${catalogLineTotal(line.garment_type, line.quantity).toFixed(2)}
              </span>
            </div>
          ))}
          <div className={styles.summaryLine}>
            <span>Turnaround Speed</span>
            <span style={{ fontWeight: 'var(--font-semibold)', color: isExpress24 ? 'var(--color-gold-dark)' : 'var(--color-navy)' }}>
              {isExpress24
                ? '24-Hour Express (Match-Ready Tomorrow)'
                : 'Standard, 2 Business Days (Included)'}
            </span>
          </div>
          {expressSurcharge > 0 && (
            <div className={styles.summaryLine}>
              <span>Express Surcharge (+50%)</span>
              <span style={{ color: 'var(--color-gold-text)', fontWeight: 'var(--font-bold)' }}>
                +${expressSurcharge.toFixed(2)}
              </span>
            </div>
          )}
          {deliveryLine(styles.summaryLine)}
          {extendedReach && !isRoutine && onJoinRoutine && (
            <div className={styles.extendedReachRoutine}>
              <span>
                {EXTENDED_REACH_LABEL}: ${extendedReach.fullFee.toFixed(0)} → ${extendedReach.routineFee.toFixed(2)} for Routine members
              </span>
              <Button variant="outline" size="sm" onClick={onJoinRoutine}>
                Join the Routine
              </Button>
            </div>
          )}
          {detectedZone && (
            <div className={styles.summaryLine}>
              <span>Area Coverage Minimum</span>
              <span style={{ fontWeight: '600', color: 'var(--color-navy)' }}>
                ${detectedZone.minimumOrder.toFixed(0)}.00 ({detectedZone.name})
              </span>
            </div>
          )}
        </div>

        {/* Promo Code Input */}
        <div className={styles.promoSection}>
          <div className={styles.promoInputRow}>
            <Input
              id="promo-code-input"
              aria-label="Enter Promo Code"
              placeholder="Enter Promo Code"
              value={promoCodeInput}
              onChange={(e) => setPromoCodeInput(e.target.value)}
            />
            <Button
              variant="secondary"
              onClick={handleApplyPromo}
              aria-label="Apply promo code"
            >
              Apply
            </Button>
          </div>
          {appliedPromo && (
            <p className={styles.promoApplied}>
              ✓ Code <strong>{appliedPromo.code}</strong> applied ({promoLabel(appliedPromo)} OFF)
            </p>
          )}
          {!appliedPromo && promoNotice && (
            <p className={styles.promoNotice} role="status">
              {promoNotice}
            </p>
          )}
          {setRepCode && (
            <div style={{ marginTop: 'var(--space-3)' }}>
              <RepCodeField id="rep-code-input" value={repCode} onChange={setRepCode} />
            </div>
          )}
          {showCardSharer && setCardSharerPhone && (
            <div style={{ marginTop: 'var(--space-3)' }}>
              <Input
                id="card-sharer-phone"
                label={CARD_SHARER_LABEL}
                placeholder="(214) 555-0100"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                maxLength={20}
                value={cardSharerPhone}
                onChange={(e) => setCardSharerPhone(e.target.value)}
                helperText={CARD_SHARER_HELP}
              />
            </div>
          )}
        </div>

        {/* Zone Minimum Gap Notice */}
        {zoneMinimumGap > 0 && detectedZone && (
          <div className={styles.gapNotice}>
            <Icon icon={TriangleAlert} size={20} />
            <div>
              <div className={styles.gapNoticeTitle}>
                Add ${zoneMinimumGap.toFixed(2)} to reach your area&apos;s ${detectedZone.minimumOrder.toFixed(0)} minimum
              </div>
              <div className={styles.gapNoticeText}>
                {detectedZone.name} has a ${detectedZone.minimumOrder.toFixed(0)} order minimum{extendedReach ? ', plus the Extended Reach delivery fee' : ' for complimentary door-to-door courier service'}. Your garment subtotal is currently ${subtotal.toFixed(2)}. Please add more dry clean garments or increase wash &amp; fold weight to proceed.
              </div>
            </div>
          </div>
        )}

        {/* Total Box */}
        <div className={styles.totalBox}>
          <div className={styles.totalRow}>
            <span>Garment Subtotal</span>
            <span>${subtotal.toFixed(2)}</span>
          </div>
          {expressSurcharge > 0 && (
            <div className={styles.totalRow}>
              <span>24-Hour Express Surcharge (+50%)</span>
              <span style={{ color: 'var(--color-gold-text)', fontWeight: 'bold' }}>
                +${expressSurcharge.toFixed(2)}
              </span>
            </div>
          )}
          {frequencyDiscount > 0 && (
            <div className={styles.totalRowDiscount}>
              <span>
                {frequency === 'weekly' ? 'Weekly Recurring Plan (10% Off)' : 'Bi-Weekly Recurring Plan (5% Off)'}
              </span>
              <span>-${frequencyDiscount.toFixed(2)}</span>
            </div>
          )}
          {promoDiscount > 0 && (
            <div className={styles.totalRowDiscount}>
              <span>
                {orderTwoDiscount > 0
                  ? `Order two ($${orderTwoDiscount} off, automatic)`
                  : introDiscount > 0
                    ? INTRO_LABEL
                    : `Promo Code (${appliedPromo?.code || 'Code'} - ${appliedPromo ? promoLabel(appliedPromo) : `${discountPercent}%`})`}
              </span>
              <span>-${promoDiscount.toFixed(2)}</span>
            </div>
          )}
          {frequencyDiscount <= 0 && promoDiscount <= 0 && discountAmount > 0 && (
            <div className={styles.totalRowDiscount}>
              <span>Discount ({discountPercent}%)</span>
              <span>-${discountAmount.toFixed(2)}</span>
            </div>
          )}
          {deliveryLine(styles.totalRow)}
          {environmentalFee !== undefined && environmentalFee > 0 && (
            <div className={styles.totalRow}>
              <span>{ENV_FEE_LABEL}</span>
              <span>+${environmentalFee.toFixed(2)}</span>
            </div>
          )}
          {salesTax !== undefined && salesTax > 0 && (
            <div className={styles.totalRow}>
              <span>{SALES_TAX_LABEL}</span>
              <span>+${salesTax.toFixed(2)}</span>
            </div>
          )}
          <div className={styles.finalTotalRow}>
            <span>Authorized Total</span>
            <span className={styles.finalAmount}>${(finalTotal ?? total).toFixed(2)}</span>
          </div>
          {environmentalFee !== undefined && environmentalFee > 0 && (
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)', marginTop: 'var(--space-2)' }}>{ENV_FEE_NOTE}</p>
          )}
        </div>
      </div>

      <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)', textAlign: 'center', marginTop: 'var(--space-4)', marginBottom: 'var(--space-3)', lineHeight: 'var(--leading-relaxed)' }}>
        By scheduling this pickup, you agree to our{' '}
        <Link href={ROUTES.terms} target="_blank" style={{ color: 'var(--color-navy)', fontWeight: 'bold', textDecoration: 'underline' }}>
          Terms of Service
        </Link>{' '}
        and{' '}
        <Link href={ROUTES.privacy} target="_blank" style={{ color: 'var(--color-navy)', fontWeight: 'bold', textDecoration: 'underline' }}>
          Privacy Policy
        </Link>
        . Card on file is verified and only settled once garments are weighed and inspected at intake.{' '}
        {FAILED_PICKUP_POLICY}{' '}
        <Link href={ROUTES.pricing} target="_blank" style={{ color: 'var(--color-navy)', textDecoration: 'underline' }}>
          Full policy
        </Link>
      </p>

      <div className={styles.buttonSplit}>
        <Button variant="outline" onClick={onBack}>
          ← Back
        </Button>
        <Button
          variant="primary"
          size="lg"
          onClick={onContinue}
          disabled={zoneMinimumGap > 0}
        >
          {zoneMinimumGap > 0
            ? `Add $${zoneMinimumGap.toFixed(2)} to Reach Minimum`
            : 'Proceed to Payment Vault →'}
        </Button>
      </div>
    </Card>
  );
}
