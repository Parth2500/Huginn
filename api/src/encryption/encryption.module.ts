import { Module } from '@nestjs/common';
import { ClaimLimiter } from './claim-limiter';
import { EncryptionController } from './encryption.controller';
import { EncryptionService } from './encryption.service';

@Module({
  controllers: [EncryptionController],
  providers: [EncryptionService, ClaimLimiter],
  exports: [EncryptionService],
})
export class EncryptionModule {}
