import { Stage } from '@idp-education/iet-cdk/contracts';
import { envName, resolveOwner } from '@idp-education/iet-cdk/env';
import { App } from 'aws-cdk-lib/core';
import { buildConfig } from './environments/env-builder';
import { ServiceStack } from './service-stack';

const app: App = new App();

/**
 * cdk deploy -c stage=prod → prod. Default stage (dev) is in cdk.json → context.stage.
 * npm run deploy:personal with OWNER=eMah in .env → the personal stage, stack iet-enrolment-ms-eMah.
 * -c owner=<name> replaces OWNER for one deploy
 */
const ctx = (key: string): unknown => app.node.tryGetContext(key);
const stage: unknown = ctx('stage');
/** OWNER of .env is for the personal stage only: a shared stage with an owner is an error */
const owner: unknown = stage === Stage.PERSONAL ? resolveOwner(ctx('owner')) : ctx('owner');
const config = buildConfig(stage, owner);

new ServiceStack(app, `${config.serviceName}-${envName(config)}`, {
  config,
  env: {
    /** CDK_DEFAULT_ACCOUNT is the account of the current credentials: AWS_PROFILE locally, the OIDC role in CI */
    account: config.awsAccount ?? process.env.CDK_DEFAULT_ACCOUNT,
    region: config.awsRegion,
  },
});
