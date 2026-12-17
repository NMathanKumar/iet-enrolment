import {
  AppFunction,
  Audience,
  AudienceApi,
  Classification,
  HttpMethod,
  LambdaNetwork,
} from '@idp-education/iet-cdk/constructs';
import { resourceName } from '@idp-education/iet-cdk/env';
import { Table } from 'aws-cdk-lib/aws-dynamodb';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { Duration, Tags } from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import { StageConfig } from '../environments/types';
import { PurchaseLimitEnvironment } from '../utils';
import { StripeParameters } from './stripe-parameters';

/** How long the lambda behind the queue may work on one batch */
const WORKER_TIMEOUT_SECONDS = 30;
/** AWS asks for six times the timeout of the lambda, so a batch is not delivered again while it is processed */
const VISIBILITY_TIMEOUT_SECONDS = 6 * WORKER_TIMEOUT_SECONDS;
/** An event that failed this many times goes to the dead-letter queue */
const MAX_RECEIVE_COUNT = 5;
const DLQ_RETENTION_DAYS = 14;
const BATCH_SIZE = 10;

export interface PaymentsProps {
  config: StageConfig;
  api: AudienceApi;
  network: LambdaNetwork;
  /** The payment route resolves the signed-in user to their profile */
  userProfilesTable: Table;
  /** The payment is a field of the enrolment */
  enrolmentsTable: Table;
}

/**
 * The payment of an enrolment (MSP-2320): POST /test-takers/v1/me/enrolments/{enrolmentId}/payments behind the
 * consumer Cognito authorizer, and POST /webhooks/v1/stripe, which Stripe calls with the result.
 * The webhook only checks the signature and puts the event into a queue. A second lambda takes it from the queue
 * and changes the payment; an event it keeps failing on goes to the dead-letter queue.
 * TECH DEBT: the webhook, the queues, the lambda behind them and the Stripe parameters belong to the Stripe
 * Payment Service of the SD; the payment route stays here
 */
export class Payments extends Construct {
  constructor(scope: Construct, id: string, props: PaymentsProps) {
    super(scope, id);
    const { config, api, network, userProfilesTable, enrolmentsTable } = props;

    const stripeParameters = new StripeParameters(this, 'StripeParameters', { config });

    const createPayment = new AppFunction(this, 'CreateTestTakerMeEnrolmentPayment', {
      config,
      name: config.names.functions.createTestTakerMeEnrolmentPayment,
      entry: 'src/api/enrolments/post-payment.ts',
      handler: 'createTestTakerMeEnrolmentPayment',
      environment: {
        ENROLMENTS_TABLE: enrolmentsTable.tableName,
        USER_PROFILES_TABLE: userProfilesTable.tableName,
        /** Stripe sends the browser back there after the payment */
        TEST_TAKER_PORTAL_URL: config.testTakerPortalUrl,
        ...new PurchaseLimitEnvironment(config).environment,
        ...stripeParameters.environment,
      },
      ...network,
    });
    userProfilesTable.grantReadData(createPayment);
    enrolmentsTable.grantReadWriteData(createPayment);
    stripeParameters.grantRead(createPayment);

    /** The events that the lambda behind the queue failed on MAX_RECEIVE_COUNT times: kept to read and send again */
    const stripeEventsDlq: Queue = new Queue(this, 'StripeEventsDlq', {
      queueName: resourceName(config, config.names.stripeEventsDlq),
      retentionPeriod: Duration.days(DLQ_RETENTION_DAYS),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    const stripeEventsQueue: Queue = new Queue(this, 'StripeEventsQueue', {
      queueName: resourceName(config, config.names.stripeEventsQueue),
      visibilityTimeout: Duration.seconds(VISIBILITY_TIMEOUT_SECONDS),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      deadLetterQueue: {
        queue: stripeEventsDlq,
        maxReceiveCount: MAX_RECEIVE_COUNT,
      },
    });
    /** A Stripe event carries the email of the payer */
    for (const queue of [stripeEventsQueue, stripeEventsDlq]) {
      Tags.of(queue).add('Classification', Classification.SENSITIVE);
    }

    const stripeWebhook = new AppFunction(this, 'PostStripeWebhook', {
      config,
      name: config.names.functions.postStripeWebhook,
      entry: 'src/api/webhooks/post-stripe.ts',
      handler: 'postStripeWebhook',
      environment: {
        STRIPE_EVENTS_QUEUE_URL: stripeEventsQueue.queueUrl,
        ...stripeParameters.environment,
      },
      ...network,
    });
    stripeEventsQueue.grantSendMessages(stripeWebhook);
    stripeParameters.grantRead(stripeWebhook);

    const processStripeEvents = new AppFunction(this, 'ProcessStripeEvents', {
      config,
      name: config.names.functions.processStripeEvents,
      entry: 'src/payments/stripe/event-worker.ts',
      handler: 'processStripeEvents',
      timeout: Duration.seconds(WORKER_TIMEOUT_SECONDS),
      environment: {
        ENROLMENTS_TABLE: enrolmentsTable.tableName,
        ...stripeParameters.environment,
      },
      ...network,
    });
    enrolmentsTable.grantReadWriteData(processStripeEvents);
    stripeParameters.grantRead(processStripeEvents);
    /** The lambda answers with the events it failed on, so only those are delivered again */
    processStripeEvents.addEventSource(
      new SqsEventSource(stripeEventsQueue, {
        batchSize: BATCH_SIZE,
        reportBatchItemFailures: true,
      })
    );

    api.addRoute({
      method: HttpMethod.POST,
      audience: Audience.TEST_TAKERS,
      path: 'v1/me/enrolments/{enrolmentId}/payments',
      handler: createPayment,
    });
    api.addRoute({
      method: HttpMethod.POST,
      audience: Audience.WEBHOOKS,
      path: 'v1/stripe',
      handler: stripeWebhook,
    });
  }
}
