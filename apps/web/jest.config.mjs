// Jest, like the API and the shared package. `next/jest` transforms TypeScript with the compiler
// that comes with Next.js, so no ts-jest or Babel is needed. Types are checked by `typecheck`.
import nextJest from 'next/jest.js';

const createConfig = nextJest({ dir: './' });

export default createConfig({
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
});
