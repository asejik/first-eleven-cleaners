import { describe, expect, it } from 'vitest';
import { areaCoverage, countCoverage, knockedPercent, leftToKnock, type CoverageDoor } from '@/lib/door-coverage';

const door = (over: Partial<CoverageDoor> = {}): CoverageDoor => ({ neighbourhood_id: 'n1', block: null, last: null, dnk: false, ...over });
const visit = (outcome: NonNullable<CoverageDoor['last']>['outcome'], date = '2027-01-05') => ({ outcome, date });

describe('countCoverage', () => {
  it('counts an empty list as nothing', () => {
    expect(countCoverage([])).toEqual({ doors: 0, knocked: 0, again: 0, never: 0, dnk: 0, last: null });
    expect(knockedPercent(countCoverage([]))).toBe(0);
  });

  it('a door nobody has been to is never visited', () => {
    expect(countCoverage([door()])).toMatchObject({ doors: 1, knocked: 0, never: 1, again: 0, dnk: 0 });
  });

  it('a door whose latest visit was Not home is knocked and due a second visit', () => {
    expect(countCoverage([door({ last: visit('not_home') })])).toMatchObject({ doors: 1, knocked: 1, again: 1, never: 0 });
  });

  it('a door someone answered is knocked and not due again', () => {
    for (const outcome of ['not_interested', 'interested', 'booked', 'existing_customer', 'callback'] as const) {
      expect(countCoverage([door({ last: visit(outcome) })])).toMatchObject({ knocked: 1, again: 0, never: 0, dnk: 0 });
    }
  });

  it('a do-not-knock door is never left to knock, visited or not', () => {
    const count = countCoverage([door({ dnk: true }), door({ dnk: true, last: visit('not_home') }), door({ dnk: true, last: visit('do_not_knock') })]);
    expect(count).toMatchObject({ doors: 3, knocked: 2, again: 0, never: 0, dnk: 3 });
    expect(leftToKnock(count)).toBe(0);
  });

  it('a "Do not knock" visit whose address was taken off the list is knocked, not blocked', () => {
    expect(countCoverage([door({ last: visit('do_not_knock') })])).toMatchObject({ knocked: 1, dnk: 0, again: 0, never: 0 });
  });

  it('every door is knocked, never visited, or an unvisited do-not-knock door', () => {
    const doors = [door(), door({ last: visit('not_home') }), door({ last: visit('booked') }), door({ dnk: true }), door({ dnk: true, last: visit('interested') })];
    const c = countCoverage(doors);
    expect(c.knocked + c.never + 1).toBe(c.doors);
    expect(leftToKnock(c)).toBe(2);
    expect(knockedPercent(c)).toBe(60);
  });

  it('keeps the latest visit day', () => {
    expect(countCoverage([door({ last: visit('booked', '2027-01-04') }), door({ last: visit('not_home', '2027-01-06') }), door()]).last).toBe('2027-01-06');
  });
});

describe('areaCoverage', () => {
  const areas = [
    { id: 'n2', name: 'Plano West', active: true },
    { id: 'n1', name: 'Addison', active: true },
    { id: 'n3', name: 'Empty', active: true },
  ];

  it('lists areas that have doors, by name, and leaves out the rest', () => {
    const lines = areaCoverage(areas, [door({ neighbourhood_id: 'n2' }), door({ neighbourhood_id: 'n1' }), door({ neighbourhood_id: 'gone' })]);
    expect(lines.map((l) => l.name)).toEqual(['Addison', 'Plano West']);
  });

  it('breaks an area into its blocks in order, doors without a block last', () => {
    const [area] = areaCoverage(areas, [
      door({ block: 10, last: visit('not_home') }),
      door({ block: 2 }),
      door({ block: null, last: visit('booked') }),
      door({ block: 2, last: visit('interested', '2027-01-07') }),
    ]);
    expect(area).toMatchObject({ id: 'n1', doors: 4, knocked: 3, again: 1, never: 1, last: '2027-01-07' });
    expect(area.blocks.map((b) => b.block)).toEqual([2, 10, null]);
    expect(area.blocks[0]).toMatchObject({ doors: 2, knocked: 1, never: 1 });
    expect(area.blocks[1]).toMatchObject({ doors: 1, again: 1 });
    expect(area.blocks[2]).toMatchObject({ doors: 1, knocked: 1 });
  });

  it('the blocks add up to the area', () => {
    const doors = [door({ block: 1 }), door({ block: 1, last: visit('not_home') }), door({ block: 2, dnk: true }), door({ block: null, last: visit('booked') })];
    const [area] = areaCoverage(areas, doors);
    for (const key of ['doors', 'knocked', 'again', 'never', 'dnk'] as const) {
      expect(area.blocks.reduce((n, b) => n + b[key], 0)).toBe(area[key]);
    }
  });

  it('an area with no blocks at all has no block lines', () => {
    const [area] = areaCoverage(areas, [door(), door({ last: visit('booked') })]);
    expect(area.blocks).toEqual([]);
  });

  it('keeps a switched-off area that still has doors, marked', () => {
    const [area] = areaCoverage([{ id: 'n1', name: 'Addison', active: false }], [door()]);
    expect(area.active).toBe(false);
  });
});
