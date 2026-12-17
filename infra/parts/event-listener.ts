import { AppFunction, LambdaNetwork } from '@idp-education/iet-cdk/constructs';
import { IEventBus } from 'aws-cdk-lib/aws-events';
import { Construct } from 'constructs';
import { EventSubscriber } from '../constructs/event-subscriber';
import { StageConfig } from '../environments/types';

export interface EventListenerProps {
  config: StageConfig;
  /** The shared integration bus, imported from SSM */
  integrationBus: IEventBus;
  /** VPC settings applied to the subscriber lambda (empty → outside a VPC) */
  network: LambdaNetwork;
}

/**
 * The test subscriber: a lambda that receives every event on the shared integration bus and logs it. Proves the
 * cross-service wiring (shared bus → this service) end to end, and shows what this service sends.
 * The listeners that act on an event are in their own parts, see EnrolmentEvents
 */
export class EventListener extends Construct {
  constructor(scope: Construct, id: string, { config, integrationBus, network }: EventListenerProps) {
    super(scope, id);

    const logger = new AppFunction(this, 'IntegrationEventLogger', {
      config,
      name: config.names.functions.integrationEventLogger,
      entry: 'src/events/integration-event-logger.ts',
      handler: 'handler',
      ...network,
    });

    new EventSubscriber(this, 'IntegrationEvents', {
      config,
      ruleName: config.names.integrationEventsRule,
      bus: integrationBus,
      target: logger,
      /** No detailTypes: log everything on the bus while we wire things up (diagnostic subscriber) */
    });
  }
}
