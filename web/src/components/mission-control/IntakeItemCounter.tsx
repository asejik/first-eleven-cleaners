'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import { DRY_CLEAN_PRICES, catalogPriceLabel } from '@/lib/constants';
import { visibleItemKeys } from '@/lib/intake-items';
import styles from '@/app/mission-control/intake/page.module.css';

interface IntakeItemCounterProps {
  counts: Record<string, number>;
  onChange: (key: string, delta: number) => void;
  quotedPrices: Record<string, string>;
  onQuote: (key: string, value: string) => void;
  /** Items whose quote goes to the customer for approval */
  awaitingKeys: string[];
}

/** The item counter: most-used first, a search, the rest behind "More items" (client 2026-12-01). */
export function IntakeItemCounter({ counts, onChange, quotedPrices, onQuote, awaitingKeys }: IntakeItemCounterProps) {
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const { keys, hidden } = visibleItemKeys(counts, search, showAll);

  return (
    <div className={styles.sectionCard}>
      <h3 className={styles.sectionTitle}>
        <span>👔</span> Dry Clean &amp; Household Items
      </h3>
      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search items"
        aria-label="Search items"
        className={styles.itemSearch}
      />
      <div className={styles.itemsGrid}>
        {keys.map((key) => {
          const item = DRY_CLEAN_PRICES[key];
          const qty = counts[key] || 0;
          return (
            <div key={key} className={styles.itemCounterCard}>
              <div>
                <span className={styles.itemLabel}>{item.label}</span>
                <span className={styles.itemPrice}>
                  {catalogPriceLabel(item)} / ea{item.dozenPrice ? ` · $${item.dozenPrice.toFixed(2)} / dozen` : ''}
                </span>
              </div>
              {item.fromPrice && qty > 0 && (
                <label className={styles.itemPrice} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  Quoted price each $
                  <input
                    type="number"
                    inputMode="decimal"
                    min={item.price}
                    step="0.01"
                    placeholder={item.price.toFixed(2)}
                    value={quotedPrices[key] || ''}
                    onChange={(e) => onQuote(key, e.target.value)}
                    aria-label={`Quoted price for each ${item.label}`}
                    style={{ width: '90px' }}
                  />
                  {awaitingKeys.includes(key) && <span>needs the customer&apos;s OK</span>}
                </label>
              )}
              <div className={styles.counterActions}>
                <button type="button" className={styles.counterBtn} onClick={() => onChange(key, -1)} aria-label={`One fewer ${item.label}`}>
                  -
                </button>
                <span className={styles.qtyDisplay}>{qty}</span>
                <button type="button" className={styles.counterBtn} onClick={() => onChange(key, 1)} aria-label={`One more ${item.label}`}>
                  +
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {keys.length === 0 && <p className={styles.itemPrice}>No item matches &quot;{search}&quot;.</p>}
      {!search.trim() && (hidden > 0 || showAll) && (
        <Button variant="outlineLight" size="lg" type="button" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Fewer items' : `More items (${hidden})`}
        </Button>
      )}
    </div>
  );
}
