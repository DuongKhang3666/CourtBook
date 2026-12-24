import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Patch,
  Post,
  Put,
  Req,
  type INestApplication,
} from '@nestjs/common';
import type { Request } from 'express';
import request from 'supertest';
import type { App } from 'supertest/types';
import { RateLimit } from '../../src/common/http/rate-limit';
import { Public } from '../../src/modules/auth/auth.decorators';
import { cookieHeader, createTestApp, testClient, testEnv } from '../helpers/app';

// Nothing here queries the database, and Prisma only connects on first use
const UNUSED_DATABASE = 'postgresql://user:pass@localhost:1/unused';

@Controller('probe')
@Public()
class ProbeController {
  @Get(':id')
  one() {
    return {};
  }

  @Get()
  read(@Req() request: Request, @Ip() ip: string) {
    return { cookies: request.cookies as Record<string, string>, ip };
  }

  @Post()
  create() {
    return {};
  }

  @Put()
  replace() {
    return {};
  }

  @Patch()
  update() {
    return {};
  }

  @Delete()
  remove() {
    return {};
  }

  @Post('limited')
  @HttpCode(200)
  @RateLimit(2, 60)
  limited() {
    return {};
  }

  @Post('limited-too')
  @HttpCode(200)
  @RateLimit(2, 60)
  limitedToo() {
    return {};
  }
}

let app: INestApplication<App>;

const start = async (env?: Record<string, string>) => {
  app = await createTestApp(UNUSED_DATABASE, { env, controllers: [ProbeController] });
};

afterEach(() => app.close());

describe('Origin check', () => {
  const methods = ['post', 'put', 'patch', 'delete'] as const;

  beforeEach(() => start());

  it.each(methods)('lets %s through from the web app', async (method) => {
    const response = await testClient(app)[method]('/api/v1/probe');

    expect(response.status).toBeLessThan(300);
  });

  it.each(methods)('rejects %s without an Origin header', async (method) => {
    const response = await request(app.getHttpServer())[method]('/api/v1/probe').expect(403);

    expect(response.body).toEqual({
      code: 'FORBIDDEN',
      message: expect.any(String),
      details: {},
      requestId: response.headers['x-request-id'],
    });
  });

  it.each(['http://evil.example', `${testEnv.WEB_ORIGIN}.evil.example`, testEnv.API_URL, 'null'])(
    'rejects a POST from %s',
    async (origin) => {
      await request(app.getHttpServer()).post('/api/v1/probe').set('Origin', origin).expect(403);
    },
  );

  it('does not check GET: the VNPay IPN arrives without an Origin', async () => {
    await request(app.getHttpServer()).get('/api/v1/probe').expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/probe')
      .set('Origin', 'http://evil.example')
      .expect(200);
  });
});

describe('request errors found before the handler runs', () => {
  beforeEach(() => start());

  it.each([
    ['a body over the size limit', 413, 'application/json', `{"a":"${'x'.repeat(200_000)}"}`],
    ['an unknown charset', 415, 'application/json; charset=nope', '{}'],
  ])('keeps the 4xx status for %s', async (_name, status, type, body) => {
    await testClient(app).post('/api/v1/probe').set('Content-Type', type).send(body).expect(status);
  });

  it('answers a badly encoded path with 400', async () => {
    await request(app.getHttpServer()).get('/api/v1/probe/%FF').expect(400);
  });
});

describe('response headers', () => {
  beforeEach(() => start());

  it.each(['/api/v1/probe', '/api/v1/docs'])('are hardened on %s', async (path) => {
    const { headers } = await request(app.getHttpServer()).get(path).expect(200);

    expect(headers).not.toHaveProperty('x-powered-by');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('no-referrer');
  });

  it('still serve the Swagger assets', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/docs/swagger-ui-bundle.js')
      .expect(200)
      .expect('Content-Type', /javascript/);
  });
});

describe('cookies', () => {
  beforeEach(() => start());

  it('are readable from the request', async () => {
    const response = await testClient(app)
      .get('/api/v1/probe')
      .set('Cookie', 'access_token=abc; other=1')
      .expect(200);

    expect(response.body.cookies).toEqual({ access_token: 'abc', other: '1' });
  });

  it('can be sent back with the test helper', () => {
    const response = {
      headers: { 'set-cookie': ['a=1; Path=/; HttpOnly; Secure', 'b=2; Path=/'] },
    } as unknown as request.Response;

    expect(cookieHeader(response)).toBe('a=1; b=2');
  });
});

describe('rate limit', () => {
  const post = (path: string, forwardedFor?: string) => {
    const call = testClient(app).post(`/api/v1/probe/${path}`);
    return forwardedFor ? call.set('X-Forwarded-For', forwardedFor) : call;
  };

  it('answers 429 in the common error format after the limit', async () => {
    await start({ RATE_LIMIT_ENABLED: 'true' });

    await post('limited').expect(200);
    await post('limited').expect(200);
    const response = await post('limited').expect(429);

    expect(response.body).toEqual({
      code: 'TOO_MANY_REQUESTS',
      message: expect.any(String),
      details: {},
      requestId: response.headers['x-request-id'],
    });
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    // Each route has its own counter
    await post('limited-too').expect(200);
  });

  it('does not limit routes without the decorator', async () => {
    await start({ RATE_LIMIT_ENABLED: 'true' });

    for (let attempt = 0; attempt < 100; attempt++) {
      await testClient(app).get('/api/v1/probe').expect(200);
    }
  });

  it('can be turned off', async () => {
    await start();

    for (let attempt = 0; attempt < 5; attempt++) await post('limited').expect(200);
  });

  it('ignores X-Forwarded-For when no proxy is trusted', async () => {
    await start({ RATE_LIMIT_ENABLED: 'true' });

    await post('limited', '1.1.1.1').expect(200);
    await post('limited', '2.2.2.2').expect(200);
    await post('limited', '3.3.3.3').expect(429);
  });

  it('counts by the address the trusted proxy added, not by what the client wrote', async () => {
    await start({ RATE_LIMIT_ENABLED: 'true', TRUST_PROXY_HOPS: '1' });

    // Left entry: forged by the client. Right entry: appended by our proxy.
    await post('limited', '1.1.1.1, 203.0.113.7').expect(200);
    await post('limited', '2.2.2.2, 203.0.113.7').expect(200);
    await post('limited', '3.3.3.3, 203.0.113.7').expect(429);
    await post('limited', '203.0.113.8').expect(200);

    const response = await testClient(app)
      .get('/api/v1/probe')
      .set('X-Forwarded-For', '9.9.9.9, 203.0.113.7');
    expect(response.body.ip).toBe('203.0.113.7');
  });
});
