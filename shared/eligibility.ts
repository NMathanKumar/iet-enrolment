/** The environment variables of a lambda that runs the purchase check. The infra sets them from `eligibility` of the stage config */
export const EligibilityEnv = {
  FRAUD_SCORE_THRESHOLD: 'ELIGIBILITY_FRAUD_SCORE_THRESHOLD',
  CACHE_SECONDS: 'ELIGIBILITY_CACHE_SECONDS',
  IPQS_URL: 'ELIGIBILITY_IPQS_URL',
} as const;

/** SD C2: IPQS. Above this fraud score the address is refused, whatever its flags say. The stage config can change it */
export const DEFAULT_FRAUD_SCORE_THRESHOLD = 90;
