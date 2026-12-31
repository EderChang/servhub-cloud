import { Module } from '@nestjs/common';
import { TicketsController } from './tickets.controller';
import { TicketsService } from './tickets.service';
import { TicketRoutingController } from './ticket-routing.controller';
import { TicketRoutingService } from './ticket-routing.service';

@Module({
  controllers: [TicketsController, TicketRoutingController],
  providers: [TicketsService, TicketRoutingService],
  exports: [TicketsService, TicketRoutingService],
})
export class TicketsModule {}
