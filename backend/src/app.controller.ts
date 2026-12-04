import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get(['health', 'health/ready'])
  getHealth() {
    return this.appService.getHealth();
  }

  @Get('health/live')
  getLiveness() {
    return this.appService.getLiveness();
  }
}
