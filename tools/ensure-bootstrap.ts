/**
 * Runs `cdk bootstrap` if the account and region don't have the CDKToolkit stack yet. `npm run deploy:dev` calls it
 * first, so a new account doesn't fail with "Has the environment been bootstrapped?".
 * Account comes from the credentials (AWS_PROFILE), region from the stage config.
 */
import { execFileSync } from 'node:child_process';
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { Stage } from '@idp-education/iet-cdk/contracts';
import { resolveOwner } from '@idp-education/iet-cdk/env';
import { buildConfig } from '../infra/environments/env-builder';
import type { StageConfig } from '../infra/environments/types';

/** Default bootstrap stack name (see cdk bootstrap --toolkit-stack-name) */
const TOOLKIT_STACK = 'CDKToolkit';

async function main(): Promise<void> {
  const stage: string | undefined = process.argv[2];
  /** The personal stage has no config without its owner (OWNER in .env) */
  const owner: unknown = stage === Stage.PERSONAL ? resolveOwner(undefined) : undefined;
  const config: StageConfig = buildConfig(stage, owner);
  if (await isBootstrapped(config.awsRegion)) {
    return;
  }
  const profile: string = process.env.AWS_PROFILE ?? 'default credentials';
  console.log(`${TOOLKIT_STACK} is not found in ${config.awsRegion} (${profile}): running cdk bootstrap`);
  execFileSync('npx', ['cdk', 'bootstrap', '-c', `stage=${stage}`], { stdio: 'inherit' });
}

async function isBootstrapped(region: string): Promise<boolean> {
  const client = new CloudFormationClient({ region });
  try {
    await client.send(new DescribeStacksCommand({ StackName: TOOLKIT_STACK }));
    return true;
  } catch (error) {
    // A missing stack is a ValidationError "... does not exist".
    // Any other error (no credentials, AccessDenied) must stop the deploy.
    if (error instanceof Error && error.name === 'ValidationError' && error.message.includes('does not exist')) {
      return false;
    }
    throw error;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
