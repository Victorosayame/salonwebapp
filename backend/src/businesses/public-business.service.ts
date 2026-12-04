import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { BusinessRepository } from './business.repository';
import { toPublicBusinessProjection } from './public-business.mapper';

@Injectable()
export class PublicBusinessService {
  constructor(
    private readonly config: ConfigService,
    private readonly businesses: BusinessRepository,
  ) {}

  async read() {
    const slug = this.config.get<string>('DEFAULT_BUSINESS_SLUG');
    if (!slug) return null;

    const business = await this.businesses.findActiveBySlug(slug);
    return business ? toPublicBusinessProjection(business) : null;
  }
}
