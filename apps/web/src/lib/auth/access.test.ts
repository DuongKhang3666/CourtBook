import type { User } from '@courtbook/shared';
import { getAccess } from './access';

const owner: User = {
  id: '3f2b8f0e-6c4a-4c1e-9d55-0a4f1f1f2b10',
  email: 'chu.san@example.com',
  fullName: 'Chủ Sân',
  phone: '0900000000',
  role: 'OWNER',
};

describe('getAccess', () => {
  it.each([
    ['still loading', { user: undefined, isError: false }, undefined, 'loading'],
    ['the session check failed', { user: undefined, isError: true }, undefined, 'error'],
    ['a guest', { user: null, isError: false }, undefined, 'guest'],
    ['any signed-in user', { user: owner, isError: false }, undefined, 'allowed'],
    ['the right role', { user: owner, isError: false }, ['OWNER'], 'allowed'],
    ['the wrong role', { user: owner, isError: false }, ['ADMIN'], 'forbidden'],
    ['a failed refetch of a known user', { user: owner, isError: true }, undefined, 'allowed'],
  ] as const)('%s', (_, state, roles, expected) => {
    expect(getAccess(state, roles)).toBe(expected);
  });
});
