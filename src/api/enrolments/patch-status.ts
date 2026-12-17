import { DEVELOPMENT_AUDIT_USER_ID } from '../../helper/auth';
import { runLocally } from '../../helper/run-locally';
import { enrolmentSchema, statusChanges } from '../../models/enrolment/model';
import { requireEnrolment, updateEnrolment } from '../../models/enrolment/repository';
import { restApiHandler } from '../rest-api-wrapper';
import type { ApiGatewayHandler } from '../types';
import { enrolmentPath, updateEnrolmentStatusBody } from './contract';

/**
 * PATCH /development/v1/enrolments/{enrolmentId}/status: a development tool that sets the status of any enrolment
 * by hand, in place of the payment and the test that will set it. Any status can follow any other.
 * CONFIRMED stands for the purchase too, so it opens the test window of an enrolment that has none.
 * No token (the development audience), so there is no owner check; the route is not deployed to prod
 */
export const patchEnrolmentStatus: ApiGatewayHandler = restApiHandler(
  {
    path: enrolmentPath,
    body: updateEnrolmentStatusBody,
    response: enrolmentSchema,
    summary: 'Set the status of any enrolment (development tool)',
    errors: [404],
  },
  async ({ path, body }) => {
    const existing = await requireEnrolment(path.enrolmentId);
    const changes = statusChanges(existing, body.status);
    return updateEnrolment(existing.id, changes, DEVELOPMENT_AUDIT_USER_ID);
  }
);

if (import.meta.main) {
  /** Needs ENROLMENTS_TABLE in .env and the id of an enrolment */
  void runLocally(patchEnrolmentStatus, {
    path: { enrolmentId: '<enrolment id>' },
    body: { status: 'CONFIRMED' },
  });
}
