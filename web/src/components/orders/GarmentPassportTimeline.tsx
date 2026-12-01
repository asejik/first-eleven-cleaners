'use client';

import { useState } from 'react';
import { Camera, Hourglass, Images, Scale, Search, Sparkles } from 'lucide-react';
import { Badge, Modal, Button, Icon } from '@/components/ui';
import type { Order, GarmentPhoto } from '@/types';
import { photoLabel } from '@/lib/match-ready';
import styles from './GarmentPassportTimeline.module.css';
import { publicActor } from '@/lib/order-labels';

interface GarmentPassportTimelineProps {
  order: Order;
}

export function GarmentPassportTimeline({ order }: GarmentPassportTimelineProps) {
  const [viewMode, setViewMode] = useState<'comparison' | 'gallery'>('comparison');
  const [zoomPhoto, setZoomPhoto] = useState<{ url: string; title: string; notes?: string | null } | null>(null);

  const photos = order.photos || [];
  // Only what has happened (client 2026-12-01): the plant's intake photo, else the pickup photo
  const intakePhoto = photos.find((p) => p.photo_type === 'intake');
  const primaryIntake = intakePhoto || photos.find((p) => p.photo_type === 'pickup_proof');
  const weighed = !['booked', 'picked_up', 'cancelled'].includes(order.status);
  // The Match-Ready return photo comes first (client 2026-10-14), then the delivery proof
  const returnPhotos = [...photos.filter((p) => p.photo_type === 'return'), ...photos.filter((p) => p.photo_type === 'delivery_proof')];

  const primaryReturn = returnPhotos[0];

  return (
    <div className={styles.passportContainer}>
      {/* Header */}
      <div className={styles.headerRow}>
        <div>
          <h2 className={styles.title}><Icon icon={Camera} /> Garment Passport™ Visual Inspection</h2>
          <p className={styles.subtitle}>
            &ldquo;You see what we see.&rdquo; High-resolution timestamped visual records from pickup to return delivery.
          </p>
        </div>

        <div className={styles.viewSwitcher}>
          <button
            type="button"
            className={`${styles.switchBtn} ${viewMode === 'comparison' ? styles.switchBtnActive : ''}`}
            onClick={() => setViewMode('comparison')}
          >
            <Icon icon={Sparkles} /> Side-by-Side Split View
          </button>
          <button
            type="button"
            className={`${styles.switchBtn} ${viewMode === 'gallery' ? styles.switchBtnActive : ''}`}
            onClick={() => setViewMode('gallery')}
          >
            <Icon icon={Images} /> All Records ({photos.length})
          </button>
        </div>
      </div>

      {weighed && order.weight_lbs ? (
        <div className={styles.metricsBar}>
          <div className={styles.metricCard}>
            <span className={styles.metricIcon}><Icon icon={Scale} size={22} /></span>
            <div>
              <span className={styles.metricLabel}>Digital Scale Verification</span>
              <p className={styles.metricValue}>{order.weight_lbs} lbs Verified</p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Side-by-Side Comparison View */}
      {viewMode === 'comparison' ? (
        <div className={styles.splitGrid}>
          {/* Left: Intake Inspection Record */}
          <div className={styles.comparisonCard}>
            <div className={`${styles.cardBanner} ${styles.intakeBanner}`}>
              <span><Icon icon={Search} /> {intakePhoto ? '1. Intake Digital Check' : '1. Pickup'}</span>
              <Badge variant="warning">{intakePhoto ? 'Initial Intake' : 'At Pickup'}</Badge>
            </div>

            <div
              className={styles.imageFrame}
              onClick={() =>
                primaryIntake &&
                setZoomPhoto({
                  url: primaryIntake.photo_url,
                  title: photoLabel(primaryIntake.photo_type),
                  notes: primaryIntake.condition_notes,
                })
              }
              title="Click to view full uncropped photo"
            >
              <span className={styles.zoomBadge}><Icon icon={Search} /> Click to Expand</span>
              {primaryIntake ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={primaryIntake.photo_url}
                  alt="Intake Garment Record"
                  className={styles.garmentImg}
                />
              ) : (
                <div style={{ color: '#94a3b8', fontSize: 'var(--text-xs)' }}>No photo yet</div>
              )}
            </div>

            <div className={styles.captionBox}>
              <span className={styles.captionTitle}>{intakePhoto ? 'Condition Recorded at Central Scale' : 'Photo Taken at Pickup'}</span>
              <p className={styles.captionNote}>
                {primaryIntake?.condition_notes || (primaryIntake ? 'Photo recorded.' : 'A photo appears here once it is taken.')}
              </p>
              {primaryIntake?.captured_at && (
                <span className={styles.timestamp}>
                  Captured {new Date(primaryIntake.captured_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} by {publicActor(primaryIntake.captured_by || 'our intake team')}
                </span>
              )}
            </div>
          </div>

          {/* Right: Pristine Return / Delivery Record */}
          <div className={styles.comparisonCard}>
            <div className={`${styles.cardBanner} ${styles.returnBanner}`}>
              <span><Icon icon={Sparkles} /> 2. Return &amp; Delivery</span>
              {primaryReturn && <Badge variant="delivered">Match-Ready Return</Badge>}
            </div>

            <div
              className={styles.imageFrame}
              onClick={() =>
                primaryReturn &&
                setZoomPhoto({
                  url: primaryReturn.photo_url,
                  title: 'Delivered Match-Ready Return',
                  notes: primaryReturn.condition_notes,
                })
              }
              title="Click to view full uncropped photo"
            >
              <span className={styles.zoomBadge}><Icon icon={Search} /> Click to Expand</span>
              {primaryReturn ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={primaryReturn.photo_url}
                  alt="Return Garment Proof"
                  className={styles.garmentImg}
                />
              ) : (
                <div style={{ color: '#94a3b8', fontSize: 'var(--text-xs)', textAlign: 'center', padding: '20px' }}>
                  <span><Icon icon={Hourglass} /> No return photo yet</span>
                  <p style={{ margin: '4px 0 0', fontSize: '10px' }}>Final return photo will be logged upon porch drop-off.</p>
                </div>
              )}
            </div>

            <div className={styles.captionBox}>
              <span className={styles.captionTitle}>{primaryReturn ? 'Quality Assurance & Doorstep Proof' : 'Return'}</span>
              <p className={styles.captionNote}>
                {primaryReturn?.condition_notes || (order.status === 'delivered' ? 'Delivered.' : order.status === 'in_cleaning' ? 'Your order is being cleaned.' : 'The return photo appears here once it is taken.')}
              </p>
              {primaryReturn?.captured_at && (
                <span className={styles.timestamp}>
                  Logged {new Date(primaryReturn.captured_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} by {publicActor(primaryReturn.captured_by || 'our driver')}
                </span>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Gallery View */
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 'var(--space-4)' }}>
          {photos.map((photo: GarmentPhoto) => (
            <div key={photo.id} className={styles.comparisonCard}>
              <div
                className={styles.imageFrame}
                onClick={() =>
                  setZoomPhoto({
                    url: photo.photo_url,
                    title: photoLabel(photo.photo_type),
                    notes: photo.condition_notes,
                  })
                }
              >
                <span className={styles.zoomBadge}><Icon icon={Search} /> Expand</span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.photo_url} alt="Passport Record" className={styles.garmentImg} />
              </div>
              <div className={styles.captionBox}>
                <span className={styles.captionTitle}>
                  {photoLabel(photo.photo_type)}
                </span>
                <p className={styles.captionNote}>{photo.condition_notes || 'Verified'}</p>
                <span className={styles.timestamp}>
                  {new Date(photo.captured_at).toLocaleDateString()} {new Date(photo.captured_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Fullscreen Lightbox Zoom Modal */}
      <Modal
        isOpen={Boolean(zoomPhoto)}
        onClose={() => setZoomPhoto(null)}
        title={`${zoomPhoto?.title || 'Garment Passport Photo Record'}`}
        size="lg"
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' }}>
          {zoomPhoto && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={zoomPhoto.url}
              alt="High-resolution preview"
              style={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain', borderRadius: 'var(--radius-lg)' }}
            />
          )}
          {zoomPhoto?.notes && (
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-navy)', margin: 0, fontWeight: 'bold' }}>
              Condition Note: {zoomPhoto.notes}
            </p>
          )}
          <Button variant="primary" size="sm" onClick={() => setZoomPhoto(null)}>
            Close Photo Record
          </Button>
        </div>
      </Modal>
    </div>
  );
}
