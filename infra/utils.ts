import { EligibilityEnv } from '../shared/eligibility';
import { StageConfig } from './environments/types';

/** The purchase limit for a lambda that checks it: read there by assertPurchaseLimitNotReached() */
export class PurchaseLimitEnvironment {
  /** Spread into the `environment` of the lambda */
  readonly environment: Record<string, string>;

  constructor({ purchaseLimit }: StageConfig) {
    this.environment = {
      PURCHASE_LIMIT_COUNT: String(purchaseLimit.count),
      PURCHASE_LIMIT_WINDOW_DAYS: String(purchaseLimit.windowDays),
    };
  }
}

/** The purchase check for a lambda that runs it: read there by assertEligibleToPurchase() */
export class EligibilityEnvironment {
  /** Spread into the `environment` of the lambda */
  readonly environment: Record<string, string>;

  constructor({ eligibility }: StageConfig) {
    this.environment = {
      [EligibilityEnv.FRAUD_SCORE_THRESHOLD]: String(eligibility.fraudScoreThreshold),
      [EligibilityEnv.CACHE_SECONDS]: String(eligibility.cacheSeconds),
      [EligibilityEnv.IPQS_URL]: eligibility.ipqsUrl,
    };
  }
}
