import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Put,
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
import { BusinessHoursDto, ReplaceScheduleDto } from './schedule.dto';
import {
  invalidSchedule,
  scheduleTag,
  SchedulingService,
} from './scheduling.service';

@Controller('admin')
@UseFilters(AuthExceptionFilter)
@UseGuards(SessionAuthGuard)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    exceptionFactory: invalidSchedule,
  }),
)
export class SchedulingController {
  constructor(private readonly schedules: SchedulingService) {}

  @Get('business/hours')
  @Header('Cache-Control', 'no-store')
  async hours(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.schedules.getBusinessHours(actor);
    response.setHeader('ETag', scheduleTag('business-hours', result.version));
    return result;
  }

  @Put('business/hours')
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  async replaceHours(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Body() body: BusinessHoursDto,
    @Headers('if-match') tag: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.schedules.replaceBusinessHours(actor, body, tag);
    response.setHeader('ETag', scheduleTag('business-hours', result.version));
    return result;
  }

  @Get('staff/:id/schedule')
  @Header('Cache-Control', 'no-store')
  async staffSchedule(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Param() { id }: CatalogueId,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.schedules.getStaffSchedule(actor, id);
    response.setHeader('ETag', scheduleTag('schedule', result.version));
    return result;
  }

  @Put('staff/:id/schedule')
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  async replaceStaffSchedule(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Param() { id }: CatalogueId,
    @Body() body: ReplaceScheduleDto,
    @Headers('if-match') tag: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.schedules.replaceStaffSchedule(
      actor,
      id,
      body,
      tag,
    );
    response.setHeader('ETag', scheduleTag('schedule', result.version));
    return result;
  }
}
