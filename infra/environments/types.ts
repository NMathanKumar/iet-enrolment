import type { ApiStageConfig, StageOverrides as Overrides } from '@idp-education/iet-cdk/env';

export interface StageConfig extends ApiStageConfig {
  /** The Test Taker Portal, without a slash at the end. Stripe sends the browser back there after a payment */
  testTakerPortalUrl: string;

  /**
   * Product rule (MSP-2772): a test taker can buy at most `count` tests in any `windowDays` days. The lambdas that
   * check it get the numbers as PURCHASE_LIMIT_COUNT and PURCHASE_LIMIT_WINDOW_DAYS
   */
  purchaseLimit: {
    count: number;
    windowDays: number;
  };

  /**
   * The purchase check of the SD (eligibility): the IP address of the test taker is looked up in IPQS before an enrolment
   * is created. The lambda that runs it gets these values as ELIGIBILITY_* (see EligibilityEnv)
   */
  eligibility: {
    /** The address is refused above this fraud score (SD: 90) */
    fraudScoreThreshold: number;
    /** How long a lambda instance keeps the answer of IPQS for an address. 0: it keeps nothing */
    cacheSeconds: number;
    /** The address of the IP lookup of IPQS, without the key and the IP address (they are added to the path) */
    ipqsUrl: string;
  };

  /**
   * Short names. The iet-cdk name helpers add the rest:
   * resourceName() → iet-enrolment-ms-<name>-dev, envSuffixed() → <name>-dev
   */
  names: {
    api: string;
    /** DynamoDB tables owned by this service */
    tables: {
      userProfiles: string;
      /** Products and their per-country fees in one table (single-table design) */
      catalogue: string;
      enrolments: string;
    };
    /** Secondary indexes on this service's tables */
    indexes: {
      /** GSI on user-profiles: resolves the Cognito sub → profile (PK sub) */
      userProfilesSub: string;
      /** GSI on enrolments: the enrolments of a profile (PK userProfileId) */
      enrolmentsUserProfileId: string;
    };
    /** {verb}-{entityCamel}-v{N} (Request Response Pattern) */
    functions: {
      getTestTakerMe: string;
      createTestTakerMe: string;
      updateTestTakerMe: string;
      deleteTestTakerMe: string;
      /** Public product catalogue */
      getProducts: string;
      createTestTakerMeEnrolment: string;
      getTestTakerMeEnrolments: string;
      patchTestTakerMeEnrolmentCheckInDetails: string;
      createTestTakerMeEnrolmentPayment: string;
      /** Called by Stripe. Technical debt: it belongs to the Stripe Payment Service */
      postStripeWebhook: string;
      /** Behind the queue of Stripe events: changes the payment of an enrolment. The same technical debt */
      processStripeEvents: string;
      /** Development tool, not deployed to prod */
      patchEnrolmentStatus: string;
      /** Public, unauthenticated health check */
      getHealth: string;
      /** The test subscriber on the integration bus */
      integrationEventLogger: string;
      /** The listener of EnrolmentAcknowledged: confirms the enrolment */
      onEnrolmentAcknowledged: string;
      /** The listener of IdentityVerificationChanged: saves the last attempt on the enrolment */
      onIdentityVerificationChanged: string;
    };
    /** EventBridge rule that routes integration-bus events to the test subscriber lambda */
    integrationEventsRule: string;
    /** EventBridge Pipe from the enrolments table stream to the integration bus, and the queue of its failures */
    enrolmentChangedPipe: string;
    enrolmentChangedDlq: string;
    /** EventBridge rule that routes EnrolmentAcknowledged to its listener, and the queue of its failures */
    enrolmentAcknowledgedRule: string;
    enrolmentAcknowledgedDlq: string;
    /** EventBridge rule that routes IdentityVerificationChanged to its listener, and the queue of its failures */
    identityVerificationChangedRule: string;
    identityVerificationChangedDlq: string;
    /**
     * Leaves of this service's own SSM parameters the lambdas read at run time: /iet/{env}/enrolment-ms/<leaf>.
     * The stack does not create them: they are put into SSM by hand, so no key is in the repository
     */
    parameters: {
      /** All the Stripe parameters at once, for the right to read them: 'stripe/*' */
      stripePrefix: string;
      stripeSecretKey: string;
      stripePublishableKey: string;
      stripeWebhookSigningSecret: string;
      /** Both eligibility parameters at once, for the right to read them: 'eligibility/*' */
      eligibilityPrefix: string;
      /** SecureString: the API key of IPQS */
      ipqsApiKey: string;
      /** String: the countries where the test is sold, ISO 3166-1 alpha-2 separated by commas */
      supportedCountries: string;
    };
    /** SQS queue between the Stripe webhook and the lambda that processes its events, and the queue of the failures */
    stripeEventsQueue: string;
    stripeEventsDlq: string;
  };
}

/** A stage file overrides only what differs from common */
export type StageOverrides = Overrides<StageConfig>;
