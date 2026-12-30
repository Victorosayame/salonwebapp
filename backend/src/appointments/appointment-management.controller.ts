import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Patch,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  AuthExceptionFilter,
  authError,
  authRequestId,
} from '../auth/auth.errors';
import {
  CsrfGuard,
  CsrfProtected,
  SessionAuthGuard,
} from '../auth/auth.guards';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { AppointmentManagementService } from './appointment-management.service';
import {
  AppointmentListQuery,
  AppointmentRescheduleInput,
  AppointmentStatusInput,
} from './appointment-management.dto';

@Controller('admin/appointments')
@UseGuards(SessionAuthGuard)
@UseFilters(AuthExceptionFilter)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    exceptionFactory: () =>
      authError(400, 'INVALID_BOOKING_INPUT', 'Invalid appointment input.'),
  }),
)
export class AppointmentManagementController {
  constructor(private readonly management: AppointmentManagementService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Query() query: AppointmentListQuery, @Req() req: AuthenticatedRequest) {
    return this.management.list(req.auth!, query);
  }
  @Get(':id')
  @Header('Cache-Control', 'no-store')
  async detail(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.management.detail(req.auth!, id);
    res.setHeader('ETag', `"appointment-${result.eventVersion}"`);
    return result;
  }
  @Patch(':id/status')
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  async status(
    @Param('id') id: string,
    @Headers('if-match') etag: string | undefined,
    @Body() body: AppointmentStatusInput,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.management.status(
      req.auth!,
      id,
      etag,
      body,
      authRequestId(req),
    );
    res.setHeader('ETag', `"appointment-${result.eventVersion}"`);
    return result;
  }
  @Patch(':id/reschedule')
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  async reschedule(
    @Param('id') id: string,
    @Headers('if-match') etag: string | undefined,
    @Body() body: AppointmentRescheduleInput,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.management.reschedule(
      req.auth!,
      id,
      etag,
      body,
      authRequestId(req),
    );
    res.setHeader('ETag', `"appointment-${result.eventVersion}"`);
    return result;
  }
}
