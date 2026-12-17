import { resourceName } from '@idp-education/iet-cdk/env';
import { IEventBus, Rule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { IFunction } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { StageConfig } from '../environments/types';

export interface EventSubscriberProps {
  config: StageConfig;
  /** Short name: 'integration-events-to-logger' → iet-enrolment-ms-integration-events-to-logger-dev */
  ruleName: string;
  /** The bus to subscribe to (the shared integration bus, imported from SSM) */
  bus: IEventBus;
  /** Lambda invoked for each matching event */
  target: IFunction;
  /**
   * detail-types to match, PascalCase {Entity}{Action}. Omit to match every event on the bus
   * (useful for a diagnostic subscriber)
   */
  detailTypes?: string[];
}

/**
 * An EventBridge rule on a bus that invokes a lambda. EventBridge adds the invoke permission to the lambda itself.
 * The rule lives in this stack but targets the shared bus imported from SSM
 */
export class EventSubscriber extends Construct {
  readonly rule: Rule;

  constructor(scope: Construct, id: string, { config, ruleName, bus, target, detailTypes }: EventSubscriberProps) {
    super(scope, id);

    this.rule = new Rule(this, 'Rule', {
      ruleName: resourceName(config, ruleName),
      eventBus: bus,
      /** No detailTypes → match any event with a source (a catch-all for diagnostics) */
      eventPattern: detailTypes ? { detailType: detailTypes } : { source: [{ prefix: '' }] as unknown as string[] },
      targets: [new LambdaFunction(target)],
    });
  }
}
