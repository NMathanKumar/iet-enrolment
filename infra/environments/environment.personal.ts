import { Stage } from '@idp-education/iet-cdk/contracts';
import { StageOverrides } from './types';

/**
 * A developer's own copy of the service: npm run deploy:personal with OWNER=eMah in .env → iet-enrolment-ms-eMah.
 * The stack is named after the owner, not after the stage.
 * No account and no VPC here: the stack goes to the account of AWS_PROFILE, and its lambdas run outside a VPC,
 * so the same stage works in any account a developer has
 */
export const PERSONAL_CONFIG: StageOverrides = {
  stage: Stage.PERSONAL,
  /** Test data only: full payloads help debugging */
  redactPii: false,
};
