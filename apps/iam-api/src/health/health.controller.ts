import { Controller, Get } from '@nestjs/common';
import { SkipRateLimit } from '../shared/rate-limit/rate-limit.decorators.js';

@Controller('health')
@SkipRateLimit()
export class HealthController {
    @Get()
    check() {
        return {
            status: 'ok',
            service: 'iam-api',
            timestamp: new Date().toISOString(),
        };
    }
}