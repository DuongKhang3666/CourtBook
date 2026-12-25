import { parseVenueFilters, sharedDistrictNote, venuesHref, venuesTitle } from './filters';

const TODAY = '2026-12-24';
const parse = (params: Record<string, string | string[]>) => parseVenueFilters(params, TODAY);

describe('parseVenueFilters', () => {
  it('reads every filter', () => {
    const { filters, dateIgnored } = parse({
      q: '  Cầu Vồng ',
      district: 'Quận 1',
      sport: 'PICKLEBALL',
      date: '2026-12-25',
      page: '3',
    });

    expect(filters).toEqual({
      q: 'Cầu Vồng',
      district: 'Quận 1',
      sport: 'PICKLEBALL',
      date: '2026-12-25',
      page: 3,
    });
    expect(dateIgnored).toBe(false);
  });

  it('leaves out empty and broken values instead of failing', () => {
    const { filters } = parse({
      q: '',
      district: '   ',
      sport: 'TENNIS',
      date: 'hôm nay',
      page: '-1',
    });

    expect(filters).toEqual({ page: 1 });
  });

  it('drops a search text longer than the API accepts', () => {
    expect(parse({ q: 'a'.repeat(101) }).filters.q).toBeUndefined();
  });

  it.each(['2026-12-23', '2027-01-08'])('drops the date %s and says so', (date) => {
    const { filters, dateIgnored } = parse({ date });

    expect(filters.date).toBeUndefined();
    expect(dateIgnored).toBe(true);
  });
});

describe('venuesHref', () => {
  it('leaves out what is not set, and page 1', () => {
    expect(venuesHref()).toBe('/venues');
    expect(venuesHref({ q: '', page: 1 })).toBe('/venues');
    expect(venuesHref({ sport: 'BADMINTON', page: 2 })).toBe('/venues?sport=BADMINTON&page=2');
  });

  it('escapes what the visitor typed, so it reads back unchanged', () => {
    const href = venuesHref({ q: 'a&sport=x', district: 'Quận 1' });

    const params = Object.fromEntries(new URL(href, 'http://web.invalid').searchParams);
    expect(parse(params).filters).toEqual({ q: 'a&sport=x', district: 'Quận 1', page: 1 });
  });
});

describe('venuesTitle', () => {
  it('names the sport and the district', () => {
    expect(venuesTitle({ page: 1 })).toBe('Sân cầu lông và pickleball');
    expect(venuesTitle({ sport: 'BADMINTON', district: 'Quận 1', page: 1 })).toBe(
      'Sân cầu lông tại Quận 1',
    );
  });
});

describe('sharedDistrictNote', () => {
  const venues = (...cities: string[]) => cities.map((city) => ({ city }));

  it('says that the district of the filter is in several cities, and names them', () => {
    expect(sharedDistrictNote('Quận 1', venues('TP. Hồ Chí Minh', 'Cần Thơ', 'Cần Thơ'))).toBe(
      'Có Quận 1 ở nhiều thành phố (Cần Thơ, TP. Hồ Chí Minh). Xem thành phố ghi trên từng cơ sở.',
    );
  });

  it('says nothing for one city, or without a district filter', () => {
    expect(sharedDistrictNote('Quận 1', venues('Cần Thơ', 'Cần Thơ'))).toBeNull();
    expect(sharedDistrictNote(undefined, venues('Cần Thơ', 'Đà Nẵng'))).toBeNull();
  });
});
