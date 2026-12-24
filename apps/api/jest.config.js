/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/test', '<rootDir>/prisma'],
  testRegex: '\\.spec\\.ts$',
  transform: { '^.+\\.ts$': 'ts-jest' },
  // The generated Prisma client imports "./x.js" while the file on disk is "./x.ts"
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  moduleFileExtensions: ['ts', 'js', 'json'],
  // Most suites start their own PostgreSQL container. One per CPU core overloads Docker: on 16 cores
  // stopping a container then took more than 5 seconds. Four at a time is also faster in total.
  maxWorkers: 4,
  // The default of 5 seconds is too short for the hooks that start and stop containers
  testTimeout: 30_000,
};
