import { z } from 'zod';
import { now } from './dynamodb';

/**
 * Who changed a record and when: the same four fields on every entity that has them (profile, enrolment).
 * Declared once, for the table (auditAttributes) and for the API (auditFields)
 */

/** ElectroDB attributes: spread into the attributes of an entity. createdBy / modifiedBy come from getAuditUserId */
export const auditAttributes = {
  createdOn: {
    type: 'string',
    required: true,
    readOnly: true,
    default: now,
  },
  modifiedOn: {
    type: 'string',
    required: true,
    watch: '*',
    default: now,
    set: now,
  },
  createdBy: {
    type: 'string',
    required: true,
    readOnly: true,
  },
  modifiedBy: {
    type: 'string',
    required: true,
  },
} as const;

/** Who did it, for the createdBy / modifiedBy fields. See getAuditUserId */
export const auditUserIdSchema = z.string().meta({
  id: 'AuditUserId',
  description: '{user pool id}:{sub} of the access token of the user who did it',
});

/** Zod fields: spread into the z.object of a model */
export const auditFields = {
  createdOn: z.iso.datetime().describe('When the record was created'),
  modifiedOn: z.iso.datetime().describe('When the record was last modified'),
  createdBy: auditUserIdSchema,
  modifiedBy: auditUserIdSchema,
};

/** The audit values of a new record: its creator is also the last one who modified it */
export const createdBy = (auditUserId: string): Record<'createdBy' | 'modifiedBy', string> => ({
  createdBy: auditUserId,
  modifiedBy: auditUserId,
});
