'use client';

import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import { Lock } from 'lucide-react';
import { Loader, ButtonLink, Icon } from '@/components/ui';
import { ROUTES } from '@/lib/constants';
import type { UserRole } from '@/types';

import styles from './AuthGuard.module.css';

interface AuthGuardProps {
  children: ReactNode;
  allowedRoles?: UserRole[];
}

const emptySubscribe = () => () => {};

export function AuthGuard({ children, allowedRoles }: AuthGuardProps) {
  const isMounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const { user, isLoading, isAuthenticated } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (isMounted && !isLoading && !isAuthenticated) {
      router.push(ROUTES.login);
    }
  }, [isMounted, isLoading, isAuthenticated, router]);

  if (!isMounted || isLoading) {
    return <Loader fullScreen text="Verifying credentials & role authorization..." />;
  }

  if (!isAuthenticated || !user) {
    return null;
  }

  const userRole: UserRole = user.role || 'customer';

  // Check role if specified
  if (allowedRoles && !allowedRoles.includes(userRole)) {
    const roleDestination =
      userRole === 'driver'
        ? { label: 'Go to Driver App', href: ROUTES.staffDriver }
        : userRole === 'intake_staff'
        ? { label: 'Go to Central Intake', href: ROUTES.intake }
        : userRole === 'rep'
        ? { label: 'Go to My Rep Page', href: ROUTES.rep }
        : userRole === 'sales_manager'
        ? { label: 'Go to the Sales Command Center', href: ROUTES.salesCommandCenter }
        : userRole === 'admin'
        ? { label: 'Go to Mission Control', href: ROUTES.missionControl }
        : { label: 'Go to Customer Portal', href: ROUTES.dashboard };

    return (
      <div className={styles.restrictedContainer}>
        <div className={styles.restrictedCard}>
          <div className={styles.restrictedIcon}><Icon icon={Lock} size={48} strokeWidth={1.5} /></div>
          <h2 className={styles.restrictedTitle}>Access Restricted</h2>
          <p className={styles.restrictedDescription}>
            Your account role (<strong className={styles.roleHighlight}>{userRole.toUpperCase()}</strong>) does not have permission to view this operational area.
          </p>
          <div className={styles.actionButtons}>
            <ButtonLink href={roleDestination.href} variant="primary" fullWidth size="md">
              {roleDestination.label} →
            </ButtonLink>
            <ButtonLink href={ROUTES.home} variant="ghost" fullWidth size="sm">
              Return to Home Pitch
            </ButtonLink>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
