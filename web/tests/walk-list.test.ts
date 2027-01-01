import { describe, expect, it } from 'vitest';
import { countToDo, doorKeyOf, groupDoors, homeKeyOf, isToDo, latestVisits, localVisitFrom, searchDoors, sortDoors, withLocalVisits, type WalkArea, type WalkDoor } from '@/lib/walk-list';
import { VisitSchema } from '@/lib/field-visits';

const door = (o: Partial<WalkDoor> & { street: string }): WalkDoor => ({ id: o.street + (o.unit ?? ''), unit: null, zip: '75001', block: null, kind: 'home', business_name: null, last: null, dnk: false, ...o });
const area = (doors: WalkDoor[]): WalkArea => ({ id: 'a1', name: 'Addison', territory_id: '1A', zips: ['75001'], doors });
const day = (iso: string) => iso.slice(0, 10);

describe('the latest visit at each door', () => {
  it('takes the newest visit, matched on the whole address', () => {
    const latest = latestVisits(
      [
        { street: '123 Spring Valley Road', unit: null, zip: '75001', outcome: 'not_home', recorded_at: '2027-01-05T21:00:00Z' },
        { street: '123 Spring Valley Rd', unit: null, zip: '75001', outcome: 'interested', recorded_at: '2027-01-06T21:00:00Z' },
        { street: '123 Spring Creek Pkwy', unit: null, zip: '75001', outcome: 'not_interested', recorded_at: '2027-01-07T21:00:00Z' },
        { street: null, unit: null, zip: null, outcome: 'booked', recorded_at: '2027-01-08T21:00:00Z' },
      ],
      day
    );
    expect(latest.get(doorKeyOf({ street: '123 Spring Valley Rd', zip: '75001' }))).toMatchObject({ outcome: 'interested', date: '2027-01-06' });
    expect(latest.size).toBe(2);
  });
  it('a visit typed with the suite in the street matches the door with that unit', () => {
    const latest = latestVisits([{ street: '5000 Legacy Dr Ste 100', unit: null, zip: '75001', outcome: 'callback', recorded_at: '2027-01-05T21:00:00Z' }], day);
    expect(latest.has(doorKeyOf({ street: '5000 Legacy Dr', unit: '100', zip: '75001' }))).toBe(true);
    expect(latest.has(doorKeyOf({ street: '5000 Legacy Dr', unit: '200', zip: '75001' }))).toBe(false);
  });
});

describe('the key visits and do-not-knock go by', () => {
  it('a suite typed in the street box gives the same key as the door with that unit', () => {
    expect(homeKeyOf({ street: '5000 Legacy Dr Ste 100', zip: '75001' })).toBe('5000|legacy|100|75001');
    expect(homeKeyOf({ street: '5000 Legacy Dr', unit: 'Suite 100', zip: '75001' })).toBe('5000|legacy|100|75001');
    expect(homeKeyOf({ street: '12 Elm St', zip: '75001' })).toBe('12|elm||75001');
  });
});

describe('walking order and groups', () => {
  const doors = [door({ street: '12 Elm St', block: 2 }), door({ street: '9 Oak Ln' }), door({ street: '100 Elm St', block: 1 }), door({ street: '2 Elm St', block: 1 }), door({ street: '2 Elm St', unit: '10', block: 1 }), door({ street: '2 Elm St', unit: '9', block: 1 })];
  it('block, then street, then house number as a number, then unit', () => {
    expect(sortDoors(doors).map((d) => `${d.block}:${d.street} ${d.unit ?? ''}`.trim())).toEqual(['1:2 Elm St', '1:2 Elm St 9', '1:2 Elm St 10', '1:100 Elm St', '2:12 Elm St', 'null:9 Oak Ln']);
  });
  it('groups by block when the area has blocks, with the rest last', () => {
    expect(groupDoors(sortDoors(doors)).map((g) => [g.label, g.doors.length])).toEqual([['Block 1', 4], ['Block 2', 1], ['No block', 1]]);
  });
  it('groups by street when no door has a block', () => {
    const plain = sortDoors([door({ street: '9 Oak Ln' }), door({ street: '2 Elm St' }), door({ street: '4 Elm St' })]);
    expect(groupDoors(plain).map((g) => [g.label, g.doors.length])).toEqual([['Elm St', 2], ['Oak Ln', 1]]);
  });
  it('finds a door by number, street or business name', () => {
    const list = [door({ street: '12 Elm St' }), door({ street: '5000 Legacy Dr', unit: '100', business_name: 'Ace Dental' })];
    expect(searchDoors(list, 'ace').length).toBe(1);
    expect(searchDoors(list, '12 elm').length).toBe(1);
    expect(searchDoors(list, 'legacy 100').length).toBe(1);
    expect(searchDoors(list, ' ').length).toBe(2);
    expect(searchDoors(list, 'main').length).toBe(0);
  });
});

describe('what is still to do', () => {
  it('never visited, or not home on an earlier day; never a do-not-knock door', () => {
    expect(isToDo(door({ street: '1 Elm St' }), '2027-01-06')).toBe(true);
    expect(isToDo(door({ street: '1 Elm St', last: { outcome: 'not_home', date: '2027-01-05' } }), '2027-01-06')).toBe(true);
    expect(isToDo(door({ street: '1 Elm St', last: { outcome: 'not_home', date: '2027-01-06' } }), '2027-01-06')).toBe(false);
    expect(isToDo(door({ street: '1 Elm St', last: { outcome: 'not_interested', date: '2027-01-05' } }), '2027-01-06')).toBe(false);
    expect(isToDo(door({ street: '1 Elm St', dnk: true }), '2027-01-06')).toBe(false);
    expect(countToDo([door({ street: '1 Elm St' }), door({ street: '2 Elm St', dnk: true })], '2027-01-06')).toBe(1);
  });
});

describe('what was tapped on this phone', () => {
  const base = area([door({ street: '1 Elm St', block: 1 }), door({ street: '3 Elm St', block: 1, last: { outcome: 'interested', date: '2027-01-09' } })]);
  it('shows the outcome at once and leaves the server list untouched', () => {
    const out = withLocalVisits(base, [{ street: '1 Elm Street', unit: null, zip: '75001', outcome: 'not_home', date: '2027-01-06' }]);
    expect(out[0].last).toEqual({ outcome: 'not_home', date: '2027-01-06' });
    expect(base.doors[0].last).toBeNull();
  });
  it('"Do not knock again" marks the door', () => {
    expect(withLocalVisits(base, [{ street: '1 Elm St', unit: null, zip: '75001', outcome: 'do_not_knock', date: '2027-01-06' }])[0].dnk).toBe(true);
  });
  it('never replaces a later visit the server already has', () => {
    expect(withLocalVisits(base, [{ street: '3 Elm St', unit: null, zip: '75001', outcome: 'not_home', date: '2027-01-06' }])[1].last?.outcome).toBe('interested');
  });
  it('a door added at the door appears in its block, once', () => {
    const add = { street: '2 Elm St', unit: null, zip: '75001', outcome: 'callback' as const, date: '2027-01-06', add: { neighbourhood_id: 'a1', block: 1 } };
    const out = withLocalVisits(base, [add, add]);
    expect(out.map((d) => d.street)).toEqual(['1 Elm St', '2 Elm St', '3 Elm St']);
    expect(out[1]).toMatchObject({ block: 1, last: { outcome: 'callback' } });
  });
  it('a typed visit at an address not on the list, or added to another area, adds nothing', () => {
    expect(withLocalVisits(base, [{ street: '8 Oak Ln', unit: null, zip: '75001', outcome: 'not_home', date: '2027-01-06' }]).length).toBe(2);
    expect(withLocalVisits(base, [{ street: '8 Oak Ln', unit: null, zip: '75001', outcome: 'not_home', date: '2027-01-06', add: { neighbourhood_id: 'other', block: null } }]).length).toBe(2);
  });
  it('reads a waiting visit from the queue, and nothing else', () => {
    const payload = { street: '2 Elm St', unit: null, zip: '75001', outcome: 'booked', recorded_at: '2027-01-06T22:00:00Z', door: { neighbourhood_id: 'a1', block: 4 } };
    expect(localVisitFrom({ kind: 'visit', payload }, day, '2027-01-07')).toEqual({ street: '2 Elm St', unit: null, zip: '75001', outcome: 'booked', date: '2027-01-06', add: { neighbourhood_id: 'a1', block: 4 } });
    expect(localVisitFrom({ kind: 'prospect', payload }, day, '2027-01-07')).toBeNull();
    expect(localVisitFrom({ kind: 'visit', payload: { ...payload, outcome: 'nonsense' } }, day, '2027-01-07')).toBeNull();
  });
});

describe('what the visit API accepts for "Add a door"', () => {
  const visit = { client_id: '7b0a3c8e-6f0e-4d5b-9c1a-2f3e4d5c6b7a', street: '2 Elm St', zip: '75001', outcome: 'not_home' };
  const id = '11111111-1111-4111-8111-111111111111';
  it('an area and a block from 1 to 9999, or no block', () => {
    expect(VisitSchema.safeParse({ ...visit, door: { neighbourhood_id: id, block: 3 } }).success).toBe(true);
    expect(VisitSchema.safeParse({ ...visit, door: { neighbourhood_id: id, block: null } }).success).toBe(true);
    expect(VisitSchema.safeParse(visit).success).toBe(true);
    expect(VisitSchema.safeParse({ ...visit, door: { neighbourhood_id: id, block: 0 } }).success).toBe(false);
    expect(VisitSchema.safeParse({ ...visit, door: { neighbourhood_id: 'addison', block: 1 } }).success).toBe(false);
  });
});
