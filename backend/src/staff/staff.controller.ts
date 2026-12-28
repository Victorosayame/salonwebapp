import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseFilters,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentAuthentication } from '../auth/auth.decorators';
import { AuthExceptionFilter } from '../auth/auth.errors';
import {
  CsrfGuard,
  CsrfProtected,
  SessionAuthGuard,
} from '../auth/auth.guards';
import type { AuthenticatedContext } from '../auth/auth.types';
import { CatalogueId } from '../services/catalogue.dto';
import { DirectoryService } from './directory.service';
import {
  PublicSlug,
  StaffAssignmentInput,
  StaffAssignmentParams,
  StaffFields,
  StaffPatch,
  StaffQuery,
} from './staff.dto';
import { staffBadInput, StaffService, staffTag } from './staff.service';

const validation = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  exceptionFactory: staffBadInput,
});

@Controller('admin/staff')
@UseGuards(SessionAuthGuard)
@UseFilters(AuthExceptionFilter)
@UsePipes(validation)
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Query() query: StaffQuery,
  ) {
    return this.staff.list(actor, query);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  async detail(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Param() { id }: CatalogueId,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.staff.detail(actor, id);
    response.setHeader('ETag', staffTag(result.version));
    return result;
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  async create(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Body() body: StaffFields,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.staff.write(actor, body);
    response.setHeader('ETag', staffTag(result.version));
    return result;
  }

  @Patch(':id')
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  async update(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Param() { id }: CatalogueId,
    @Body() body: StaffPatch,
    @Headers('if-match') tag: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.staff.write(actor, body, id, tag);
    response.setHeader('ETag', staffTag(result.version));
    return result;
  }

  @Put(':id/services/:serviceId')
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  async assign(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Param() { id, serviceId }: StaffAssignmentParams,
    @Body() body: StaffAssignmentInput,
    @Headers('if-match') tag: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.staff.assign(actor, id, serviceId, body, tag);
    response.setHeader('ETag', staffTag(result.version));
    return result;
  }
}

@Controller('public')
@UseFilters(AuthExceptionFilter)
@UsePipes(validation)
export class DirectoryController {
  constructor(private readonly directory: DirectoryService) {}

  @Get('staff')
  staff(@Query() query: StaffQuery) {
    if (query.status !== undefined || query.isActive !== undefined)
      throw staffBadInput();
    return this.directory.staff(
      undefined,
      query.cursor,
      Number(query.limit ?? 25),
    );
  }

  @Get('staff/:slug')
  professional(@Param() { slug }: PublicSlug) {
    return this.directory.staff(slug);
  }

  @Get('services')
  services(@Query() query: StaffQuery) {
    if (query.status !== undefined || query.isActive !== undefined)
      throw staffBadInput();
    return this.directory.services(
      undefined,
      query.cursor,
      Number(query.limit ?? 25),
    );
  }

  @Get('services/:slug')
  service(@Param() { slug }: PublicSlug) {
    return this.directory.services(slug);
  }
}
