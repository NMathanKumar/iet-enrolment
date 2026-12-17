/**
 * Every SSM parameter the lambdas read. The value is the environment variable that holds the name of the
 * parameter: the infra sets it, so the code never builds a name (/iet/dev/enrolment-ms/...) by hand.
 * The lambdas read the value of the parameter with getParameterValue() of src/helper/ssm.ts
 */
export const SsmParameter = {
  STRIPE_SECRET_KEY: 'STRIPE_SECRET_KEY_PARAMETER',
  /** Not a secret: the browser gets it. It is in SSM so that all the keys of one Stripe account are in one place */
  STRIPE_PUBLISHABLE_KEY: 'STRIPE_PUBLISHABLE_KEY_PARAMETER',
  STRIPE_WEBHOOK_SIGNING_SECRET: 'STRIPE_WEBHOOK_SIGNING_SECRET_PARAMETER',
  /** The API key of IPQS (SecureString) for the purchase eligibility check */
  IPQS_API_KEY: 'IPQS_API_KEY_PARAMETER',
  /**
   * The countries where the test is sold, as ISO 3166-1 alpha-2 codes separated by commas: `AU,NZ,GB`. It is a
   * plain String, not a secret. It is in SSM and not in the code so that opening a country needs no deploy: a lambda
   * instance sees the new list within a few minutes
   */
  ELIGIBILITY_SUPPORTED_COUNTRIES: 'ELIGIBILITY_SUPPORTED_COUNTRIES_PARAMETER',
} as const;

export type SsmParameter = (typeof SsmParameter)[keyof typeof SsmParameter];
