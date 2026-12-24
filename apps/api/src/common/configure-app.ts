import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AllExceptionsFilter } from './errors/all-exceptions.filter';
import { requestId } from './http/request-id';

export const API_PREFIX = 'api/v1';

/** Setup shared by main.ts and the tests, so tests exercise the same HTTP behaviour. */
export function configureApp(app: INestApplication) {
  app.use(requestId);
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  const config = new DocumentBuilder().setTitle('CourtBook API').setVersion('1').build();
  // Under the API prefix so it is also reachable through the web app's /api rewrite
  SwaggerModule.setup(`${API_PREFIX}/docs`, app, () => SwaggerModule.createDocument(app, config));
}
