import { describe, expect, it } from 'vitest';
import { PlanImportSchema, blocksLabel, checkPlanRows, formatBlocks, mondayOf, parseBlocks, planDay, readPlanRows, type PlanContext, type PlanRowInput } from '@/lib/week-plan';
import { AssignmentSchema, copyPlan } from '@/lib/sales-assignments';

describe('blocks as typed', () => {
  it('reads ranges and single blocks, in order, once each', () => {
    expect(parseBlocks('1-3, 7')).toEqual([1, 2, 3, 7]);
    expect(parseBlocks('7 2;2')).toEqual([2, 7]);
    expect(parseBlocks('')).toEqual([]);
    expect(parseBlocks('4–6')).toEqual([4, 5, 6]);
    expect(parseBlocks('1 - 3, 7')).toEqual([1, 2, 3, 7]);
  });
  it('refuses what is not a block', () => {
    for (const bad of ['0', '3-1', 'a', '1-', '10000', '1.5', '1-500']) expect(parseBlocks(bad)).toBeNull();
  });
  it('writes them back as ranges', () => {
    expect(formatBlocks([3, 1, 2, 7, 9, 10])).toBe('1-3, 7, 9-10');
    expect(formatBlocks([])).toBe('');
    expect(blocksLabel([4])).toBe('block 4');
    expect(blocksLabel([4, 5])).toBe('blocks 4-5');
    expect(blocksLabel([])).toBe('');
  });
});

describe('the day column', () => {
  it('a weekday counts from the week’s Monday, whichever day of the week is given', () => {
    expect(mondayOf('2027-01-07')).toBe('2027-01-04');
    expect(mondayOf('2027-01-10')).toBe('2027-01-04');
    expect(planDay('Mon', '2027-01-04')).toBe('2027-01-04');
    expect(planDay('thursday', '2027-01-06')).toBe('2027-01-07');
    expect(planDay('Sat.', '2027-01-04')).toBe('2027-01-09');
  });
  it('a date as 2027-01-05 or 1/5/2027', () => {
    expect(planDay('2027-01-05', '2027-01-04')).toBe('2027-01-05');
    expect(planDay('1/5/2027', '2027-01-04')).toBe('2027-01-05');
    expect(planDay('1/5/27', '2027-01-04')).toBe('2027-01-05');
  });
  it('refuses what is not a day', () => {
    for (const bad of ['', 'T', 'tomorrow', '2027-02-30', '13/1/2027', '5 Jan']) expect(planDay(bad, '2027-01-04')).toBeNull();
  });
});

describe('reading pasted rows', () => {
  it('with a header row the columns can be in any order', () => {
    const { rows, hadHeader } = readPlanRows('Associate\tDate\tNeighbourhood\tBlock\nAda Obi\tMon\tAddison\t1-3');
    expect(hadHeader).toBe(true);
    expect(rows).toEqual([{ line: 2, day: 'Mon', associate: 'Ada Obi', area: 'Addison', blocks: '1-3', doors: '', prospects: '', bookings: '', note: '' }]);
  });
  it('without one they are taken in the set order', () => {
    const { rows, hadHeader } = readPlanRows('Mon,Ada Obi,Addison,"1-3, 7",30,4,1,Gate code 12');
    expect(hadHeader).toBe(false);
    expect(rows[0]).toMatchObject({ line: 1, blocks: '1-3, 7', doors: '30', note: 'Gate code 12' });
  });
});

const ctx: PlanContext = {
  today: '2027-01-05',
  weekStart: '2027-01-04',
  associates: [
    { id: 'ada', name: 'Ada Obi', codes: [{ code: '1A-W1-AO', territory_id: '1A' }] },
    { id: 'bo', name: 'Bo Lee', codes: [{ code: '1B-W1-BL', territory_id: '1B' }] },
    { id: 'bo2', name: 'Bo Lee', codes: [] },
  ],
  areas: [
    { id: 'addison', name: 'Addison', territory_id: '1A' },
    { id: 'oak-a', name: 'Oak Park', territory_id: '1A' },
    { id: 'oak-b', name: 'Oak Park', territory_id: '1B' },
  ],
  blocksByArea: new Map([['addison', new Set([1, 2, 3])]]),
};
const row = (o: Partial<PlanRowInput>): PlanRowInput => ({ line: 2, day: 'Wed', associate: 'Ada Obi', area: 'Addison', blocks: '', doors: '', prospects: '', bookings: '', note: '', ...o });
const reason = (o: Partial<PlanRowInput>) => checkPlanRows([row(o)], ctx).refused[0]?.reason;

describe('checking a week', () => {
  it('a good row becomes a plan with the associate’s code for that territory and the usual targets', () => {
    const { ready, refused } = checkPlanRows([row({ blocks: '1-2', note: ' Gate 12 ' })], ctx);
    expect(refused).toEqual([]);
    expect(ready[0]).toMatchObject({ assignment_date: '2027-01-06', associate_id: 'ada', rep_code: '1A-W1-AO', territory_id: '1A', neighbourhood_id: 'addison', blocks: [1, 2], target_doors: 40, target_prospects: 5, target_bookings: 1, notes: 'Gate 12' });
  });
  it('an associate can be named by rep code, in any case', () => {
    expect(checkPlanRows([row({ associate: '1b-w1-bl', area: 'Oak Park' })], ctx).ready[0]).toMatchObject({ associate_id: 'bo', neighbourhood_id: 'oak-b', rep_code: '1B-W1-BL' });
  });
  it('says why a row is refused', () => {
    expect(reason({ day: 'someday' })).toContain('Day must be');
    expect(reason({ day: 'Mon' })).toBe('That day has passed.');
    expect(reason({ associate: '' })).toContain('Needs an associate');
    expect(reason({ associate: 'Zed' })).toContain('No active associate called "Zed"');
    expect(reason({ associate: 'Bo Lee' })).toContain('More than one associate');
    expect(reason({ area: '' })).toBe('Needs an area.');
    expect(reason({ area: 'Plano' })).toContain('No area called "Plano"');
    expect(reason({ blocks: 'x' })).toContain('Blocks must be');
    expect(reason({ blocks: '2-5' })).toBe('Addison has no doors in blocks 4-5.');
    expect(reason({ area: 'Oak Park', blocks: '1' })).toBe('Oak Park has no doors in block 1.');
    expect(reason({ doors: 'lots' })).toContain('Targets must be');
    expect(reason({ bookings: '501' })).toContain('Targets must be');
  });
  it('the same area name in two territories goes by the associate’s code', () => {
    expect(checkPlanRows([row({ area: 'oak park' })], ctx).ready[0].neighbourhood_id).toBe('oak-a');
    const noCode = { ...ctx, associates: [{ id: 'cy', name: 'Cy', codes: [] }] };
    expect(checkPlanRows([row({ associate: 'Cy', area: 'Oak Park' })], noCode).refused[0].reason).toContain('More than one territory');
  });
  it('one plan per associate per day: a repeat is refused, and a bad row never stops the rest', () => {
    const { ready, refused } = checkPlanRows([row({ line: 2 }), row({ line: 3, area: 'Oak Park' }), row({ line: 4, day: 'Thu' }), row({ line: 5, associate: 'Zed' })], ctx);
    expect(ready.map((r) => r.line)).toEqual([2, 4]);
    expect(refused.map((r) => [r.line, r.reason.slice(0, 22)])).toEqual([[3, 'Same associate and day'], [5, 'No active associate ca']]);
  });
});

describe('what the server accepts', () => {
  const one = { line: 2, day: 'Mon', associate: 'Ada', area: 'Addison', blocks: '', doors: '', prospects: '', bookings: '', note: '' };
  it('a week, 1 to 300 rows, checked only unless save is sent', () => {
    const parsed = PlanImportSchema.safeParse({ week_start: '2027-01-04', rows: [one] });
    expect(parsed.success && parsed.data.save).toBe(false);
    expect(PlanImportSchema.safeParse({ week_start: '2027-01-04', rows: [] }).success).toBe(false);
    expect(PlanImportSchema.safeParse({ week_start: 'next week', rows: [one] }).success).toBe(false);
    expect(PlanImportSchema.safeParse({ week_start: '2027-01-04', rows: Array.from({ length: 301 }, () => one) }).success).toBe(false);
  });
  it('the daily planner takes blocks, and "Copy from today" carries them', () => {
    const plan = { assignment_date: '2027-01-06', associate_id: '11111111-1111-4111-8111-111111111111', territory_id: '1A', target_doors: 40, target_prospects: 5, target_bookings: 1 };
    expect(AssignmentSchema.safeParse({ ...plan, blocks: [1, 2] }).success).toBe(true);
    expect(AssignmentSchema.safeParse(plan).success).toBe(true);
    expect(AssignmentSchema.safeParse({ ...plan, blocks: [0] }).success).toBe(false);
    const from = [{ associate_id: 'a', rep_code: null, territory_id: '1A', neighbourhood_id: 'n', target_doors: 1, target_prospects: 1, target_bookings: 1, notes: null, blocks: [3, 4] }];
    expect(copyPlan(from, '2027-01-07', new Set())[0].blocks).toEqual([3, 4]);
  });
});
