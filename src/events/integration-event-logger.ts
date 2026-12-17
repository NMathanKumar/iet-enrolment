import type { EventBridgeEvent } from 'aws-lambda';
import { log, setCorrelationId } from '../helper/logger';

/**
 * The test subscriber on the shared integration bus. Receives every event the rule matches and logs it, so you can
 * confirm the shared stack's bus reaches this service and see the events this service sends.
 * The listeners that act on an event are next to it, see enrolment-acknowledged.ts.
 *
 * EventBridge delivers one event per invocation (not an SQS-style batch), so there is no partial-batch response here
 */
export async function handler(event: EventBridgeEvent<string, unknown>): Promise<void> {
  setCorrelationId((event.detail as { correlationId?: string })?.correlationId ?? event.id);
  log('INTEGRATION EVENT: ', {
    id: event.id,
    source: event.source,
    detailType: event['detail-type'],
    time: event.time,
    detail: event.detail,
  });
}
