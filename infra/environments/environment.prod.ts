import { RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Stage } from '@idp-education/iet-cdk/contracts';
import { StageOverrides } from './types';

export const PROD_CONFIG: StageOverrides = {
  stage: Stage.PROD,

  /** Keep the data stores on stack deletion */
  retainData: true,
  logRetention: RetentionDays.THREE_MONTHS,

  api: {
    /** No frontend domains yet: set once the prod UI origins are known (see README → What to add next) */
    allowedOrigins: [],
    throttlingRateLimit: 100,
    throttlingBurstLimit: 200,
    /** TODO: prod Wafrule value from CloudOps */
    wafRule: undefined,
  },
};
