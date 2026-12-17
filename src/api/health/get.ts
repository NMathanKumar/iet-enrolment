import { z } from 'zod';
import { runLocally } from '../../helper/run-locally';
import { restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';

const healthSchema = z
  .object({
    status: z.string().describe('Overall health status'),
    service: z.string().describe('Name of the service'),
    stage: z.string().describe('Deployment stage (e.g. dev, sit, uat, prod)'),
    time: z.iso.datetime().describe('Time the probe was answered'),
  })
  .meta({
    id: 'Health',
    description: 'Liveness probe response',
  });

/** GET /public/v1/health: public liveness probe. No input, no dependencies — a 200 means the gateway→lambda path is up */
export const getHealth: ApiGatewayHandler = restApiHandler(
  {
    response: healthSchema,
    summary: 'Liveness probe',
  },
  async () => ({
    status: 'ok',
    service: process.env.SERVICE_NAME ?? 'iet-enrolment-ms',
    stage: process.env.STAGE ?? 'unknown',
    time: new Date().toISOString(),
  })
);

if (import.meta.main) {
  void runLocally(getHealth, {});
}
