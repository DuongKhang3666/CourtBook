import { Global, Module } from '@nestjs/common';
import { ENV, validateEnv } from './env';

@Global()
@Module({
  // A factory (not a constant) so tests can set process.env before the app is created
  providers: [{ provide: ENV, useFactory: () => validateEnv(process.env) }],
  exports: [ENV],
})
export class EnvModule {}
