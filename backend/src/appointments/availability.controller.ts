import {
  Controller,
  Get,
  Header,
  Query,
  Req,
  Res,
  UseFilters,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthExceptionFilter } from '../auth/auth.errors';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { AvailabilityQuery, invalidAvailability } from './availability.dto';
import { AvailabilityService } from './availability.service';

@Controller('public/availability')
@UseFilters(AuthExceptionFilter)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    exceptionFactory: invalidAvailability,
  }),
)
export class AvailabilityController {
  constructor(
    private readonly availability: AvailabilityService,
    private readonly limits: RateLimitService,
  ) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  async get(
    @Query() query: AvailabilityQuery,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.limits.enforce('availability', request, response);
    return this.availability.get(query);
  }
}
