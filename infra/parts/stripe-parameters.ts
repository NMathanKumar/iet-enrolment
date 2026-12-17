import { AppFunction } from '@idp-education/iet-cdk/constructs';
import { ssmPath } from '@idp-education/iet-cdk/env';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Stack } from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import { SsmParameter } from '../../shared/ssm';
import { StageConfig } from '../environments/types';

export interface StripeParametersProps {
  config: StageConfig;
}

/**
 * TECH DEBT (MSP-2320): the SSM parameters with the keys of the Stripe account.
 * The stack creates none of them, so no key is in the repository: they are made by hand on every stage.
 * This construct only knows their names and who may read them
 */
export class StripeParameters extends Construct {
  /** Tells a lambda where the parameters are: spread into its `environment` */
  readonly environment: Record<string, string>;

  /** Every Stripe parameter of this stack and nothing else in SSM: /iet/dev/enrolment-ms/stripe/* */
  private readonly allParameters: string;

  constructor(scope: Construct, id: string, { config }: StripeParametersProps) {
    super(scope, id);
    const { names } = config;
    const secretKey: string = ssmPath(config, names.parameters.stripeSecretKey);
    const publishableKey: string = ssmPath(config, names.parameters.stripePublishableKey);
    const webhookSigningSecret: string = ssmPath(config, names.parameters.stripeWebhookSigningSecret);
    this.environment = {
      [SsmParameter.STRIPE_SECRET_KEY]: secretKey,
      [SsmParameter.STRIPE_PUBLISHABLE_KEY]: publishableKey,
      [SsmParameter.STRIPE_WEBHOOK_SIGNING_SECRET]: webhookSigningSecret,
    };
    this.allParameters = ssmPath(config, names.parameters.stripePrefix);
  }

  /**
   * Lets the lambda read the Stripe parameters. A SecureString made by hand with the default key (aws/ssm) needs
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
