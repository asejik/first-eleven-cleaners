import { useQuery } from '@tanstack/react-query';
import { useDebounced } from '@/hooks/useCoverage';
import { addressIsUsable } from '@/lib/field-visits';

/**
 * The do-not-knock check for the address on screen (AT-5), shared by Record a visit and Starter
 * bag. With no signal the check can't run: `unknown` is true and the associate can carry on.
 */
export function useDoNotKnock(a: { street: string; unit: string; zip: string }) {
  const ready = a.zip.length === 5 && addressIsUsable(a);
  const address = ready ? JSON.stringify({ street: a.street.trim(), unit: a.unit.trim(), zip: a.zip }) : '';
  const key = useDebounced(address, 500);
  const { data: doNotKnock, isError } = useQuery<boolean>({
    queryKey: ['field', 'address-check', key],
    queryFn: async () => {
      const res = await fetch('/api/field/address-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: key,
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new Error('Could not check the address.');
      return Boolean((await res.json()).doNotKnock);
    },
    enabled: Boolean(key),
    staleTime: 60_000,
    retry: false,
    // Run even when the phone says it's offline (the default pauses the query), so with no signal
    // the 5-second limit gives "couldn't check" and the door can still be recorded
    networkMode: 'always',
  });
  // Only the answer for the address on screen counts; until it's in, the buttons wait
  const current = ready && key === address;
  // A re-check that fails keeps the earlier answer: a known "Do not knock" stays blocked
  const unknown = current && doNotKnock === undefined && isError;
  return { ready, address, checking: ready && !unknown && !(current && doNotKnock !== undefined), doNotKnock: current && doNotKnock === true, unknown };
}
