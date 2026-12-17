import { AppFunction, Attribute, LambdaNetwork, RowShape, TableChangePipe } from '@idp-education/iet-cdk/constructs';
import { IntegrationEvent } from '@idp-education/iet-cdk/contracts';
import { resourceName } from '@idp-education/iet-cdk/env';
import { Duration } from 'aws-cdk-lib/core';
import { Table } from 'aws-cdk-lib/aws-dynamodb';
import { IEventBus } from 'aws-cdk-lib/aws-events';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { EVENT_SOURCE } from '../../shared/events';
import { EventSubscriber } from '../constructs/event-subscriber';
import { StageConfig } from '../environments/types';

const { STRING, NUMBER, OPTIONAL_NUMBER } = Attribute;
const DLQ_RETENTION_DAYS = 14;

/**
 * `payload` of EnrolmentChanged: the attributes of a row of the enrolments table that go into the event, as
 * src/models/enrolment/repository.ts stores them. A new attribute of an enrolment goes here too, or the event
 * does not have it.
 * Not in the event: the attributes of ElectroDB, payment.eventIds (not in the API either) and
 * userProfile.guardianDetails, which has a list
 */
const ENROLMENT_PAYLOAD: RowShape = {
  id: STRING,
  userProfile: {
    id: STRING,
    sub: STRING,
    givenName: STRING,
    familyName: STRING,
    email: STRING,
    dateOfBirth: STRING,
    gender: STRING,
  },
  product: {
    id: STRING,
    name: STRING,
    fee: {
      country: STRING,
      currency: STRING,
      basePrice: NUMBER,
    },
  },
  status: STRING,
  enrolmentDateTime: STRING,
  checkInDetails: {
    countryOfResidence: STRING,
    firstLanguage: STRING,
    yearsOfEnglishEducation: OPTIONAL_NUMBER,
    resultCountry: STRING,
  },
  payment: {
    provider: STRING,
    status: STRING,
    amount: OPTIONAL_NUMBER,
    currency: STRING,
    checkoutSessionId: STRING,
    paymentIntentId: STRING,
    createdOn: STRING,
    eventId: STRING,
    eventType: STRING,
    receivedOn: STRING,
  },
  testWindow: {
    opensOn: STRING,
    closesOn: STRING,
  },
  acknowledgement: {
    externalSystemId: STRING,
    testUrl: STRING,
    createdOn: STRING,
    modifiedOn: STRING,
  },
  identityVerification: {
    id: STRING,
    status: STRING,
    reasonCode: STRING,
    createdOn: STRING,
  },
  createdOn: STRING,
  modifiedOn: STRING,
  createdBy: STRING,
  modifiedBy: STRING,
};

export interface EnrolmentEventsProps {
  config: StageConfig;
  /** The shared integration bus, imported from SSM */
  integrationBus: IEventBus;
  network: LambdaNetwork;
  /** Its stream is the source of EnrolmentChanged; the acknowledgement of SpeakNow changes its rows */
  enrolmentsTable: Table;
}

/**
 * The events of an enrolment on the shared integration bus (Test Taker Experience SD):
 * - sends EnrolmentChanged for every change of the enrolments table, through a pipe from the table stream.
 *   The shared stack forwards this event to SpeakNow;
 * - reads EnrolmentAcknowledged, the answer of SpeakNow, which confirms the enrolment. The saved change is
 *   itself a change of the table, so it sends the next EnrolmentChanged;
 * - reads IdentityVerificationChanged of iet-identity-verification-ms and saves the attempt on the enrolment
 */
export class EnrolmentEvents extends Construct {
  constructor(scope: Construct, id: string, props: EnrolmentEventsProps) {
    super(scope, id);
    const { config, integrationBus, network, enrolmentsTable } = props;

    new TableChangePipe(this, 'EnrolmentChangedPipe', {
      config,
      name: config.names.enrolmentChangedPipe,
      dlqName: config.names.enrolmentChangedDlq,
      table: enrolmentsTable,
      bus: integrationBus,
      detailType: IntegrationEvent.ENROLMENT_CHANGED,
      source: EVENT_SOURCE,
      resourceType: 'enrolment',
      payload: ENROLMENT_PAYLOAD,
    });

    /** The events that the listener failed on three times: Lambda puts them there */
    const acknowledgedDlq: Queue = new Queue(this, 'EnrolmentAcknowledgedDlq', {
      queueName: resourceName(config, config.names.enrolmentAcknowledgedDlq),
      retentionPeriod: Duration.days(DLQ_RETENTION_DAYS),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    const onEnrolmentAcknowledged = new AppFunction(this, 'OnEnrolmentAcknowledged', {
      config,
      name: config.names.functions.onEnrolmentAcknowledged,
      entry: 'src/events/enrolment-acknowledged.ts',
      handler: 'onEnrolmentAcknowledged',
      environment: { ENROLMENTS_TABLE: enrolmentsTable.tableName },
      deadLetterQueue: acknowledgedDlq,
      ...network,
    });
    enrolmentsTable.grantReadWriteData(onEnrolmentAcknowledged);

    new EventSubscriber(this, 'EnrolmentAcknowledged', {
      config,
      ruleName: config.names.enrolmentAcknowledgedRule,
      bus: integrationBus,
      target: onEnrolmentAcknowledged,
      detailTypes: [IntegrationEvent.ENROLMENT_ACKNOWLEDGED],
    });

    const identityVerificationDlq: Queue = new Queue(this, 'IdentityVerificationChangedDlq', {
      queueName: resourceName(config, config.names.identityVerificationChangedDlq),
      retentionPeriod: Duration.days(DLQ_RETENTION_DAYS),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    const onIdentityVerificationChanged = new AppFunction(this, 'OnIdentityVerificationChanged', {
      config,
      name: config.names.functions.onIdentityVerificationChanged,
      entry: 'src/events/identity-verification-changed.ts',
      handler: 'onIdentityVerificationChanged',
      environment: { ENROLMENTS_TABLE: enrolmentsTable.tableName },
      deadLetterQueue: identityVerificationDlq,
      ...network,
    });
    enrolmentsTable.grantReadWriteData(onIdentityVerificationChanged);

    new EventSubscriber(this, 'IdentityVerificationChanged', {
      config,
      ruleName: config.names.identityVerificationChangedRule,
      bus: integrationBus,
      target: onIdentityVerificationChanged,
      detailTypes: [IntegrationEvent.IDENTITY_VERIFICATION_CHANGED],
    });
  }
}
