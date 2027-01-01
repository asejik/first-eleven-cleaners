import { describe, expect, it } from 'vitest';
import { DOOR_IMPORT_MAX, DoorImportSchema, checkDoors, doorKey, keepWhatIsBlank, parseTable, readDoorRows, splitUnit } from '@/lib/door-lists';

describe('reading pasted rows or a CSV', () => {
  it('reads tab-separated rows from a spreadsheet', () => {
    expect(parseTable('a\tb\n\n c \td,e\n')).toEqual({ rows: [{ line: 1, cells: ['a', 'b'] }, { line: 3, cells: ['c', 'd,e'] }], unclosed: null });
  });
  it('a quote in a pasted spreadsheet row is just a character, and swallows nothing', () => {
    const { rows, unclosed } = parseTable('1 Elm St\t"Big D Cleaners\n2 Elm St\tJoe');
    expect(rows.map((r) => r.cells[1])).toEqual(['"Big D Cleaners', 'Joe']);
    expect(unclosed).toBeNull();
  });
  it('a CSV quote that is never closed is reported with its line', () => {
    expect(parseTable('address,name\n1 Elm St,"Big D\n2 Elm St,Joe').unclosed).toBe(2);
    expect(readDoorRows('address,zip,area\n1 Elm St,75001,"Addison').problem).toContain('Line 2');
    expect(readDoorRows('address,zip,area\n1 Elm St,75001,Addison').problem).toBeNull();
  });
  it('reads a CSV with quotes, commas inside quotes, doubled quotes and a byte-order mark', () => {
    expect(parseTable('\uFEFFaddress,name\r\n"12 Elm St, Rear", "Joe""s Cafe"\r\n').rows.map((r) => r.cells)).toEqual([['address', 'name'], ['12 Elm St, Rear', 'Joe"s Cafe']]);
  });
  it('takes columns in any order when there is a header row', () => {
    const { doors, hadHeader } = readDoorRows('ZIP,Business Name,Address,Area,Block Number,Type,Unit\n75001,Ace Dry Goods,4100 Belt Line Rd,Addison,3,business,Ste 2');
    expect(hadHeader).toBe(true);
    expect(doors).toEqual([{ line: 2, street: '4100 Belt Line Rd', unit: 'Ste 2', zip: '75001', area: 'Addison', block: '3', kind: 'business', business_name: 'Ace Dry Goods' }]);
  });
  it('without a header, takes address, unit, ZIP, area, block, type, business name', () => {
    const { doors, hadHeader } = readDoorRows('1234 Elm St\t\t75001\tAddison\t1');
    expect(hadHeader).toBe(false);
    expect(doors[0]).toMatchObject({ line: 1, street: '1234 Elm St', unit: '', zip: '75001', area: 'Addison', block: '1', kind: '', business_name: '' });
  });
  it('nothing pasted is no doors', () => {
    expect(readDoorRows('  \n ').doors).toEqual([]);
  });
  it('line numbers count blank lines, so a refused row can be found in the sheet', () => {
    expect(readDoorRows('address,zip,area\n\n1 Elm St,75001,Addison\n\n2 Elm St,75001,Addison').doors.map((d) => d.line)).toEqual([3, 5]);
  });
});

describe('checking each door', () => {
  const zips = new Set(['75001', '75006']);
  const areas = [
    { id: 'addison', name: 'Addison', zips: ['75001'], active: true },
    { id: 'any', name: 'Carrollton South', zips: [], active: true },
    { id: 'old', name: 'Old Area', zips: [], active: false },
  ];
  const door = (over: Partial<Parameters<typeof checkDoors>[0][number]> = {}) => ({ line: 2, street: '1234 Elm St', unit: '', zip: '75001', area: 'addison', block: '', kind: '', business_name: '', ...over });
  const check = (...rows: ReturnType<typeof door>[]) => checkDoors(rows, '1A', zips, areas);

  it('a home with an area and a block is ready', () => {
    expect(check(door({ block: '12' })).ready).toEqual([
      { line: 2, door_key: '1234 elm st||75001', kind_given: false, neighbourhood_id: 'addison', block: 12, street: '1234 Elm St', unit: null, zip: '75001', home_key: '1234|elm||75001', kind: 'home', business_name: null },
    ]);
  });
  it('a business name makes it a business unless the type says otherwise', () => {
    expect(check(door({ business_name: 'Ace Dry Goods' })).ready[0]).toMatchObject({ kind: 'business', business_name: 'Ace Dry Goods' });
    expect(check(door({ business_name: 'The Smiths', kind: 'Home' })).ready[0]).toMatchObject({ kind: 'home', business_name: null });
    expect(check(door({ kind: 'Apartment community', business_name: 'Elm Court' })).ready[0].kind).toBe('business');
  });
  it('refuses with the reason', () => {
    const reason = (over: Parameters<typeof door>[0]) => check(door(over)).refused[0]?.reason;
    expect(reason({ street: 'Elm St' })).toBe('Needs a house number, a street and a 5-digit ZIP.');
    expect(reason({ zip: '7500' })).toBe('Needs a house number, a street and a 5-digit ZIP.');
    expect(reason({ zip: '750011' })).toBe('Needs a house number, a street and a 5-digit ZIP.');
    expect(reason({ zip: '75093' })).toBe('ZIP 75093 is not in territory 1A.');
    expect(reason({ area: '' })).toBe('Needs an area.');
    expect(reason({ area: 'Plano West' })).toBe('No area called "Plano West" in territory 1A.');
    expect(reason({ area: 'Old Area' })).toBe('No area called "Old Area" in territory 1A.');
    expect(reason({ zip: '75006' })).toBe("ZIP 75006 is not one of Addison's ZIPs.");
    expect(reason({ block: 'B3' })).toBe('Block must be a number from 1 to 9999, or blank.');
    expect(reason({ block: '0' })).toBe('Block must be a number from 1 to 9999, or blank.');
    expect(reason({ kind: 'church' })).toBe('Type must be "home" or "business".');
  });
  it('an area without ZIPs of its own takes any ZIP of the territory', () => {
    expect(check(door({ area: 'Carrollton South', zip: '75006' })).ready).toHaveLength(1);
  });
  it('the same address twice in one list is refused the second time, however it is typed', () => {
    const r = check(door(), door({ line: 3, street: '1234 ELM STREET' }), door({ line: 4, unit: 'Apt 2' }));
    expect(r.ready.map((d) => d.line)).toEqual([2, 4]);
    expect(r.refused).toEqual([{ line: 3, address: '1234 ELM STREET, 75001', reason: 'Same address as line 2.' }]);
  });
});

describe('which addresses are the same door', () => {
  const key = (street: string, unit = '') => doorKey({ street, unit, zip: '75001' });
  it('the whole street name counts, so two streets with the same first word are two doors', () => {
    expect(key('123 Spring Valley Rd')).not.toBe(key('123 Spring Creek Pkwy'));
  });
  it('however the street type, direction or unit is written, it is one door', () => {
    expect(key('1234 North Elm Street')).toBe(key('1234 N. Elm St'));
    expect(key('5000 Legacy Drive', 'Suite 100')).toBe(key('5000 Legacy Dr', '#100'));
    expect(key('5000 Legacy Dr', '100')).not.toBe(key('5000 Legacy Dr', '200'));
  });
  it('a suite typed at the end of the address is the unit', () => {
    expect(splitUnit('5000 Legacy Dr Ste 100', '')).toEqual({ street: '5000 Legacy Dr', unit: '100' });
    expect(splitUnit('5000 Legacy Dr, #200', '')).toEqual({ street: '5000 Legacy Dr', unit: '200' });
    expect(splitUnit('5000 Legacy Dr Ste 100', 'B')).toEqual({ street: '5000 Legacy Dr Ste 100', unit: 'B' });
    expect(splitUnit('12 Unit Ct', '')).toEqual({ street: '12 Unit Ct', unit: '' });
  });
  it('two suites in one building, typed in the address column, are both ready', () => {
    const zips = new Set(['75001']);
    const areas = [{ id: 'a', name: 'Addison', zips: [], active: true }];
    const row = (line: number, street: string) => ({ line, street, unit: '', zip: '75001-1234', area: 'Addison', block: '', kind: '', business_name: '' });
    const r = checkDoors([row(2, '5000 Legacy Dr Ste 100'), row(3, '5000 Legacy Dr Ste 200'), row(4, '5000 Legacy Drive Suite 100')], '1A', zips, areas);
    expect(r.ready.map((d) => [d.line, d.street, d.unit, d.zip])).toEqual([[2, '5000 Legacy Dr', '100', '75001'], [3, '5000 Legacy Dr', '200', '75001']]);
    expect(r.refused[0]).toMatchObject({ line: 4, reason: 'Same address as line 2.' });
  });
  it('says whether the list gave a type, so a reload can keep the one already saved', () => {
    const zips = new Set(['75001']);
    const areas = [{ id: 'a', name: 'Addison', zips: [], active: true }];
    const row = (kind: string, business_name: string) => ({ line: 2, street: '1 Elm St', unit: '', zip: '75001', area: 'Addison', block: '', kind, business_name });
    expect(checkDoors([row('', '')], '1A', zips, areas).ready[0].kind_given).toBe(false);
    expect(checkDoors([row('home', '')], '1A', zips, areas).ready[0].kind_given).toBe(true);
    expect(checkDoors([row('', 'Ace')], '1A', zips, areas).ready[0].kind_given).toBe(true);
  });
});

describe('loading a door again', () => {
  const was = { block: 7, kind: 'business', business_name: 'Ace Dry Goods' };
  it('a list without a block or a type keeps the door’s own', () => {
    expect(keepWhatIsBlank({ block: null, kind: 'home', business_name: null, kind_given: false }, was)).toEqual(was);
  });
  it('what the list does give replaces it', () => {
    expect(keepWhatIsBlank({ block: 2, kind: 'home', business_name: null, kind_given: true }, was)).toEqual({ block: 2, kind: 'home', business_name: null });
  });
});

describe('what the server accepts', () => {
  const row = { line: 2, street: '1234 Elm St', unit: '', zip: '75001', area: 'Addison', block: '', kind: '', business_name: '' };
  it('a list, checked only unless told to save', () => {
    const parsed = DoorImportSchema.safeParse({ territory_id: '1A', doors: [row] });
    expect(parsed.success && parsed.data.save).toBe(false);
  });
  it('not an empty list, and not more than the limit', () => {
    expect(DoorImportSchema.safeParse({ territory_id: '1A', doors: [] }).success).toBe(false);
    expect(DoorImportSchema.safeParse({ territory_id: '1A', doors: Array.from({ length: DOOR_IMPORT_MAX + 1 }, () => row) }).success).toBe(false);
  });
});
