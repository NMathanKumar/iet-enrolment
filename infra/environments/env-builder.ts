import { Stage } from '@idp-education/iet-cdk/contracts';
import { buildConfig as buildStageConfig } from '@idp-education/iet-cdk/env';
import { COMMON_CONFIG } from './environment.common';
import { DEV_CONFIG } from './environment.dev';
import { PERSONAL_CONFIG } from './environment.personal';
import { PROD_CONFIG } from './environment.prod';
import { SIT_CONFIG } from './environment.sit';
import { UAT_CONFIG } from './environment.uat';
import { StageConfig, StageOverrides } from './types';

const STAGE_CONFIGS: Record<Stage, StageOverrides> = {
  [Stage.PERSONAL]: PERSONAL_CONFIG,
  [Stage.DEV]: DEV_CONFIG,
  [Stage.SIT]: SIT_CONFIG,
  [Stage.UAT]: UAT_CONFIG,
  [Stage.PROD]: PROD_CONFIG,
};

/** The config of a stage. Stage and owner come as strings from the CLI and .env: iet-cdk checks them */
export function buildConfig(stage: unknown, owner?: unknown): StageConfig {
  return buildStageConfig(COMMON_CONFIG, STAGE_CONFIGS, stage, owner);
}
