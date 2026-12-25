import { execFileSync } from 'node:child_process';

/**
 * For the few things no API can do yet. Runs `psql` inside the database container, which saves a
 * PostgreSQL driver in this package. Values go in as psql variables: `:'email'` is quoted by psql.
 */
function runSql(sql: string, variables: Record<string, string>) {
  const { E2E_DB_CONTAINER, E2E_DB_USER, E2E_DB_NAME } = process.env;
  const options = Object.entries(variables).flatMap(([name, value]) => ['-v', `${name}=${value}`]);
  return execFileSync(
    'docker',
    [
      ...['exec', '-i', E2E_DB_CONTAINER!, 'psql', '-U', E2E_DB_USER!, '-d', E2E_DB_NAME!],
      ...['-v', 'ON_ERROR_STOP=1', '-At', ...options],
    ],
    { input: sql, encoding: 'utf8' },
  ).trim();
}

export function lockAccount(email: string) {
  const result = runSql(`UPDATE users SET is_active = false WHERE email = :'email';`, { email });
  if (result !== 'UPDATE 1') throw new Error(`No account ${email}: ${result}`);
}

/** The unpaid holds of this customer run out now instead of in 10 minutes. No job runs here. */
export function endHolds(email: string) {
  const result = runSql(
    `UPDATE bookings SET hold_expires_at = now()
     WHERE status = 'PENDING_PAYMENT' AND user_id = (SELECT id FROM users WHERE email = :'email');`,
    { email },
  );
  if (!/^UPDATE [1-9]/.test(result)) throw new Error(`No holds of ${email}: ${result}`);
}

/**
 * Moves a booking to the last full hour that is over: the owner may only mark a game that has
 * started as missed, and no API takes a booking in the past. Returns the new start, so that the
 * test does not read a clock a second time and get another hour.
 */
export function playAnHourAgo(code: string) {
  const result = runSql(
    `UPDATE bookings SET
       start_at = date_trunc('hour', now()) - interval '2 hours',
       end_at = date_trunc('hour', now()) - interval '1 hour'
     WHERE code = :'code'
     RETURNING extract(epoch FROM start_at)::bigint;`,
    { code },
  );
  const [start, tag] = result.split(/\r?\n/);
  if (tag !== 'UPDATE 1') throw new Error(`No booking ${code}: ${result}`);
  return new Date(Number(start) * 1000);
}
