import { LOCAL_ORIGINS, Stage } from '@idp-education/iet-cdk/contracts';
import { RetentionDays } from 'aws-cdk-lib/aws-logs';
import { DEFAULT_FRAUD_SCORE_THRESHOLD } from '../../shared/eligibility';
import { StageConfig } from './types';

const APPLICATION = 'iet';
const SERVICE = 'enrolment-ms';

/**
 * The friendly domain of the API on a stage: api-enrolment.dev-iet.idp.com on dev, api-enrolment.iet.idp.com on
 * prod. The hosted zone belongs to CloudOps. A stage gets the domain when its config has it as api.customDomain;
 * the OpenAPI document lists it for every shared stage
 */
export function apiCustomDomain(stage: Stage): NonNullable<StageConfig['api']['customDomain']> {
  const hostedZoneName: string = stage === Stage.PROD ? 'iet.idp.com' : `${stage}-iet.idp.com`;
  return {
    hostedZoneName,
    domainName: `api-enrolment.${hostedZoneName}`,
  };
}

export const COMMON_CONFIG: Omit<StageConfig, 'stage'> = {
  application: APPLICATION,
  service: SERVICE,
  serviceName: `${APPLICATION}-${SERVICE}`,
  applicationService: 'LT IET Microservice: Enrolment',
  projectName: 'MSP',
  awsRegion: 'ap-southeast-1',

  retainData: false,
  logRetention: RetentionDays.ONE_MONTH,
  redactPii: true,

  api: {
    allowedOrigins: LOCAL_ORIGINS,
    throttlingRateLimit: 50,
    throttlingBurstLimit: 100,
    wafRule: 'idp-waf-nonprod-standard',
  },

  /** The local frontend. A stage with a deployed portal sets its own (dev). TODO: sit, uat and prod */
  testTakerPortalUrl: LOCAL_ORIGINS[0],

  purchaseLimit: {
    count: 5,
    windowDays: 30,
  },

  /**
   * The purchase check (SD: eligibility). It is always on. A stage whose SSM parameters (`names.parameters`) are not
   * made yet lets every purchase pass without the check, and the log says so
   */
  eligibility: {
    fraudScoreThreshold: DEFAULT_FRAUD_SCORE_THRESHOLD,
    cacheSeconds: 300,
    ipqsUrl: 'https://ipqualityscore.com/api/json/ip',
  },

  names: {
    api: 'api-gateway',

    /** DynamoDB: kebab-case, stage added by resourceName(): 'user-profiles-v2' → iet-enrolment-ms-user-profiles-v2-dev */
    tables: {
      userProfiles: 'user-profiles-v2',
      catalogue: 'catalogue',
      enrolments: 'enrolments',
    },

    /** GSI names (created on the table by infra, referenced by the ElectroDB model via env) */
    indexes: {
      userProfilesSub: 'sub-index',
      enrolmentsUserProfileId: 'userProfileId-index',
    },

    /** {verb}-{entityCamel}-v{N} (Request Response Pattern) */
    functions: {
      getTestTakerMe: 'get-testTakerMe-v1',
      createTestTakerMe: 'post-testTakerMe-v1',
      updateTestTakerMe: 'put-testTakerMe-v1',
      deleteTestTakerMe: 'delete-testTakerMe-v1',
      getProducts: 'get-products-v1',
      createTestTakerMeEnrolment: 'post-testTakerMeEnrolment-v1',
      getTestTakerMeEnrolments: 'get-testTakerMeEnrolments-v1',
      patchTestTakerMeEnrolmentCheckInDetails: 'patch-testTakerMeCheckInDetails-v1',
      createTestTakerMeEnrolmentPayment: 'post-testTakerMePayment-v1',
      postStripeWebhook: 'post-stripeWebhook-v1',
      processStripeEvents: 'process-stripeEvents-v1',
      patchEnrolmentStatus: 'patch-enrolmentStatus-v1',
      getHealth: 'get-health-v1',
      integrationEventLogger: 'on-integrationEvent-v1',
      onEnrolmentAcknowledged: 'on-enrolmentAcknowledged-v1',
      onIdentityVerificationChanged: 'on-verificationChanged-v1',
    },

    integrationEventsRule: 'integration-events-to-logger',
    enrolmentChangedPipe: 'enrolment-changed',
    enrolmentChangedDlq: 'enrolment-changed-dlq',
    enrolmentAcknowledgedRule: 'enrolment-acknowledged-to-listener',
    enrolmentAcknowledgedDlq: 'enrolment-acknowledged-dlq',
    identityVerificationChangedRule: 'verification-to-listener',
    identityVerificationChangedDlq: 'identity-verification-changed-dlq',

    /** Full path: /iet/{env}/enrolment-ms/<leaf>, see ssmPath of iet-cdk */
    parameters: {
      stripePrefix: 'stripe/*',
      stripeSecretKey: 'stripe/secret-key',
      stripePublishableKey: 'stripe/publishable-key',
      stripeWebhookSigningSecret: 'stripe/webhook-signing-secret',
      eligibilityPrefix: 'eligibility/*',
      ipqsApiKey: 'eligibility/ipqs-api-key',
      supportedCountries: 'eligibility/supported-countries',
    },

    stripeEventsQueue: 'stripe-events',
    stripeEventsDlq: 'stripe-events-dlq',
  },
};
