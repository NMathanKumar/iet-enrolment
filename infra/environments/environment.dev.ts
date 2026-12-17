import { Stage, TEST_TAKER_PORTAL_ORIGINS } from '@idp-education/iet-cdk/contracts';
import { apiCustomDomain, COMMON_CONFIG } from './environment.common';
import { StageOverrides } from './types';

/** The deployed Test Taker Portal of dev */
const TEST_TAKER_ORIGIN: string = TEST_TAKER_PORTAL_ORIGINS.dev!;

export const DEV_CONFIG: StageOverrides = {
  stage: Stage.DEV,
  /** The dev account: pins the stack env so Vpc.fromLookup can resolve at synth time (region is in common) */
  awsAccount: '046056637293',
  /** VPC LT-IET-DEV; the lambdas run in its private (with-egress) subnets LT-IET-DEV-private-a/b/c */
  vpc: {
    vpcName: 'LT-IET-DEV',
  },
  api: {
    ...COMMON_CONFIG.api,
    /** The browser may call the API from the deployed dev frontend and from the local ones */
    allowedOrigins: [...COMMON_CONFIG.api.allowedOrigins, TEST_TAKER_ORIGIN],
    /** Friendly API domain in the dev hosted zone (dev-iet.idp.com, owned by CloudOps) */
    customDomain: apiCustomDomain(Stage.DEV),
  },
  testTakerPortalUrl: TEST_TAKER_ORIGIN,
  /** Test data only: full payloads help debugging */
  redactPii: false,
};
