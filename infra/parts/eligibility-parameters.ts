import { AppFunction } from '@idp-education/iet-cdk/constructs';
import { ssmPath } from '@idp-education/iet-cdk/env';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Stack } from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import { SsmParameter } from '../../shared/ssm';
import { StageConfig } from '../environments/types';

export interface EligibilityParametersProps {
  config: StageConfig;
}

/**
 * The SSM parameters of the purchase check (eligibility): the API key of IPQS and the list of the countries where
 * the test is sold. The stack creates neither of them, so no key is in the repository: they are made by hand on
 * every stage that sells tests. Without them the check is skipped. This construct only knows their names and who may read them
 */
export class EligibilityParameters extends Construct {
  /** Tells a lambda where the parameters are: spread into its `environment` */
  readonly environment: Record<string, string>;

  /** Every eligibility parameter of this stack and nothing else in SSM: /iet/dev/enrolment-ms/eligibility/* */
  private readonly allParameters: string;

  constructor(scope: Construct, id: string, { config }: EligibilityParametersProps) {
    super(scope, id);
    const { names } = config;
    this.environment = {
      [SsmParameter.IPQS_API_KEY]: ssmPath(config, names.parameters.ipqsApiKey),
      [SsmParameter.ELIGIBILITY_SUPPORTED_COUNTRIES]: ssmPath(config, names.parameters.supportedCountries),
    };
    this.allParameters = ssmPath(config, names.parameters.eligibilityPrefix);
  }

  /**
   * Lets the lambda read the eligibility parameters. A SecureString made by hand with the default key (aws/ssm) needs
   * no KMS statement: that key lets the account's SSM callers decrypt
   */
  grantRead(handler: AppFunction): void {
    const resource: string = Stack.of(this).formatArn({
      service: 'ssm',
      resource: 'parameter',
      /** The path starts with a slash, the ARN has one slash after "parameter" */
      resourceName: this.allParameters.replace(/^\//, ''),
    });
    handler.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [resource],
      })
    );
  }
}
