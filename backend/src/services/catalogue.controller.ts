import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseFilters,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentAuthentication } from '../auth/auth.decorators';
import { authError, AuthExceptionFilter } from '../auth/auth.errors';
import {
  CsrfGuard,
  CsrfProtected,
  SessionAuthGuard,
} from '../auth/auth.guards';
import type { AuthenticatedContext } from '../auth/auth.types';
import {
  CatalogueId,
  CatalogueQuery,
  CategoryDto,
  ServiceDto,
  ServiceQuery,
} from './catalogue.dto';
import { CatalogueService, versionTag } from './catalogue.service';

@Controller('admin')
@UseGuards(SessionAuthGuard)
@UseFilters(AuthExceptionFilter)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    exceptionFactory: () =>
      authError(400, 'INVALID_CATALOGUE_INPUT', 'Invalid catalogue input.'),
  }),
)
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueService) {}

  @Get('service-categories')
  @Header('Cache-Control', 'no-store')
  categories(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Query() query: CatalogueQuery,
  ) {
    return this.catalogue.listCategories(actor, query);
  }

  @Post('service-categories')
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  async createCategory(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Body() body: CategoryDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.catalogue.writeCategory(actor, body);
    response.setHeader('ETag', versionTag('category', result.version));
    return result;
  }

  @Patch('service-categories/:id')
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  async patchCategory(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Body() body: CategoryDto,
    @Param() { id }: CatalogueId,
    @Headers('if-match') expected: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.catalogue.writeCategory(
      actor,
      body,
      id,
      expected,
    );
    response.setHeader('ETag', versionTag('category', result.version));
    return result;
  }

  @Get('services')
  @Header('Cache-Control', 'no-store')
  services(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Query() query: ServiceQuery,
  ) {
    return this.catalogue.listServices(actor, query);
  }

  @Get('services/:id')
  @Header('Cache-Control', 'no-store')
  async service(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Param() { id }: CatalogueId,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.catalogue.getService(actor, id);
    response.setHeader('ETag', versionTag('service', result.version));
    return result;
  }

  @Post('services')
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  async createService(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Body() body: ServiceDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.catalogue.writeService(actor, body);
    response.setHeader('ETag', versionTag('service', result.version));
    return result;
  }

  @Patch('services/:id')
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  async patchService(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Body() body: ServiceDto,
    @Param() { id }: CatalogueId,
    @Headers('if-match') expected: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.catalogue.writeService(actor, body, id, expected);
    response.setHeader('ETag', versionTag('service', result.version));
    return result;
  }
}
