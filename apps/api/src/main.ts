import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { validateEnv, type Env } from './common/config/env';
import { configureApp } from './common/configure-app';

async function bootstrap() {
  // Local development reads the root .env; hosting platforms set real environment variables
  const envFile = resolve(__dirname, '../../../.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  // Checked before Nest starts so a missing variable gives a short message, not a stack trace
  let env: Env;
  try {
    env = validateEnv(process.env);
  } catch (error) {
    new Logger('Bootstrap').error((error as Error).message);
    process.exit(1);
  }

  const app = await NestFactory.create(AppModule);
  configureApp(app);
  await app.listen(env.PORT);
  new Logger('Bootstrap').log(`API listening on http://localhost:${env.PORT}`);
}

void bootstrap();
