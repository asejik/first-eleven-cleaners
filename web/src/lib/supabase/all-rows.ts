const PAGE = 1000;

/**
 * Every row of a query, a page at a time: the API returns at most 1,000 rows per request,
 * whatever `.limit()` asks for. The query must be ordered so the pages don't overlap.
 */
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await page(start, start + PAGE - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}
