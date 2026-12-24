import { clearDraft, readDraft, writeDraft } from './draft';

const store = new Map<string, string>();
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
};

beforeAll(() => {
  Object.assign(globalThis, { sessionStorage: storage });
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, 'sessionStorage');
});

it('keeps a draft until it is cleared, and survives text it cannot read', () => {
  writeDraft('a', { name: 'Sân' });
  expect(readDraft('a')).toEqual({ name: 'Sân' });
  clearDraft('a');
  expect(readDraft('a')).toBeNull();
  store.set('courtbook:draft:a', '{broken');
  expect(readDraft('a')).toBeNull();
});
