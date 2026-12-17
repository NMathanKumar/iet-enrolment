import { Stage } from '@idp-education/iet-cdk/contracts';
import { App } from 'aws-cdk-lib/core';
import { buildConfig } from '../infra/environments/env-builder';
import { ServiceStack } from '../infra/service-stack';

/** The environment variables that the repositories read their table names from, at import */
export const TABLE_NAME_VARIABLES = ['USER_PROFILES_TABLE', 'CATALOGUE_TABLE', 'ENROLMENTS_TABLE'] as const;

/**
 * Handlers and repositories read their table names at import. A tool that only describes the code never calls
 * DynamoDB, so each variable gets its own name as the value: enough to import, and it tells the tables apart
 */
export function useTableNamePlaceholders(): void {
  for (const name of TABLE_NAME_VARIABLES) {
    process.env[name] ??= name;
  }
}

/**
 * The dev stack, built in this process: no deploy, no AWS call, no credentials. For the tools that describe the
 * service from its code (the OpenAPI document, the technical design).
 * Bundling is skipped: the tools need the resources, not the lambda code. The VPC and the custom domain are
 * dropped: Vpc.fromLookup and HostedZone.fromLookup (via api.customDomain) would call AWS at synth time and need
 * an account, which would break an offline check in CI
 */
export function buildOfflineStack(id: string) {
  const { vpc: _vpc, api: apiConfig, ...rest } = buildConfig(Stage.DEV);
  const { customDomain: _customDomain, ...apiWithoutDomain } = apiConfig;
  const config = {
    ...rest,
    api: apiWithoutDomain,
  };
  const app = new App({ context: { 'aws:cdk:bundling-stacks': [] } });
  const stack = new ServiceStack(app, id, {
    config,
    env: { region: config.awsRegion },
  });
  return {
    config,
    stack,
  };
}
