import { NextResponse } from 'next/server';
import { PICKUP_WINDOWS, EXPRESS_DAILY_SLOT_CAP } from '@/lib/constants';
import { createAdminClient } from '@/lib/supabase/admin';
import { DEFAULT_BOOKING_WINDOWS, getBookingWindowSettings, stopsInWindow, windowCapacity } from '@/lib/booking-windows';
import { isWindowClosed } from '@/lib/schedule';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const dateParam = searchParams.get('date');
  // Same cap the booking server enforces; not adjustable from the query string (PR-09)
  const expressCapacity = EXPRESS_DAILY_SLOT_CAP;

  if (!dateParam) {
    return NextResponse.json({ error: 'date query parameter is required (YYYY-MM-DD)' }, { status: 400 });
  }

  const selectedDate = new Date(dateParam + 'T00:00:00');
  const dayOfWeek = selectedDate.getDay(); // 0 is Sunday

  // Sunday is dark
  if (dayOfWeek === 0) {
    return NextResponse.json({
      date: dateParam,
      is_available: false,
      reason: 'Our processing hub is closed on Sundays for weekly maintenance.',
      slots: [],
      express_booked_count: 0,
      express_capacity: expressCapacity,
      express_available: false,
    });
  }

  // Query actual booked counts from orders table for this date
  const bookedMap: Record<string, number> = { morning: 0, evening: 0, express: 0 };
  const isSupabaseConfigured =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
    !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');
  let settings = DEFAULT_BOOKING_WINDOWS;

  if (isSupabaseConfigured) {
    try {
      const supabase = createAdminClient();
      const [saved, morning, evening, { count: expressCount }] = await Promise.all([
        getBookingWindowSettings(supabase),
        stopsInWindow(supabase, dateParam, 'morning'),
        stopsInWindow(supabase, dateParam, 'evening'),
        supabase
          .from('orders')
          .select('id', { count: 'exact', head: true })
          .eq('pickup_date', dateParam)
          .eq('express_tier', 'express_24hr')
          .neq('status', 'cancelled'),
      ]);
      settings = saved;
      bookedMap.morning = morning;
      bookedMap.evening = evening;
      bookedMap.express = expressCount ?? 0;
    } catch {
      // Fallback cleanly to 0 if database read fails
    }
  }

  // Return available morning and evening slots
  const slots = PICKUP_WINDOWS.map((window) => {
    const booked = bookedMap[window.id] ?? 0;
    const capacity = windowCapacity(settings);
    const isAvailable = booked < capacity && !isWindowClosed(dateParam, window.id, new Date(), settings.closeMinutes);

    return {
      id: `${dateParam}-${window.id}`,
      date: dateParam,
      window: window.id,
      label: `${window.label} (${window.start} – ${window.end})`,
      capacity,
      booked_count: booked,
      is_available: isAvailable,
    };
  });

  return NextResponse.json({
    date: dateParam,
    is_available: slots.some((s) => s.is_available),
    slots,
    express_booked_count: bookedMap.express,
    express_capacity: expressCapacity,
    express_available: bookedMap.express < expressCapacity,
  });
}
