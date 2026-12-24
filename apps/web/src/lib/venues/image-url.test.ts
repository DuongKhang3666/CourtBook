import { toImageUrl } from './image-url';

it('accepts a photo of the app and an http(s) address', () => {
  expect(toImageUrl('/images/venues/court-1.webp')).toBe('/images/venues/court-1.webp');
  expect(toImageUrl(' https://photos.example/a.jpg?w=1 ')).toBe('https://photos.example/a.jpg?w=1');
});

it.each([
  null,
  '',
  'court.jpg',
  '//evil.example/a.jpg',
  '/api/v1/auth/me',
  '/images/../api/v1/auth/me',
  '/images/a.webp?x=1',
  'javascript:alert(1)',
  'data:image/png;base64,AAAA',
  'https://',
])('refuses %j', (value) => {
  expect(toImageUrl(value)).toBeNull();
});
