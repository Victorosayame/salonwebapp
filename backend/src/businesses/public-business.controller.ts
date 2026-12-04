import { randomUUID } from 'node:crypto';
import { Controller, Get, NotFoundException } from '@nestjs/common';

import { PublicBusinessService } from './public-business.service';

@Controller('public/business')
export class PublicBusinessController {
  constructor(private readonly business: PublicBusinessService) {}

  @Get()
  async read() {
    const projection = await this.business.read();
    if (!projection) {
      throw new NotFoundException({
        statusCode: 404,
        code: 'BUSINESS_NOT_FOUND',
        message: 'Business not found.',
        requestId: randomUUID(),
      });
    }
    return projection;
  }
}
