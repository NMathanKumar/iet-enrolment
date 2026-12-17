import { AppFunction, Audience, AudienceApi, HttpMethod, LambdaNetwork } from '@idp-education/iet-cdk/constructs';
import { Construct } from 'constructs';
import { StageConfig } from '../environments/types';

export interface HealthProps {
  config: StageConfig;
  api: AudienceApi;
  network: LambdaNetwork;
}

/** Public health check: GET /public/v1/health → 200, no authorizer, no data access (MSP-2368) */
export class Health extends Construct {
  constructor(scope: Construct, id: string, { config, api, network }: HealthProps) {
    super(scope, id);

    const getHealth = new AppFunction(this, 'GetHealth', {
      config,
      name: config.names.functions.getHealth,
      entry: 'src/api/health/get.ts',
      handler: 'getHealth',
      environment: {
        SERVICE_NAME: config.serviceName,
      },
      ...network,
    });

    api.addRoute({
      method: HttpMethod.GET,
      audience: Audience.PUBLIC,
      path: 'v1/health',
      handler: getHealth,
    });
  }
}
