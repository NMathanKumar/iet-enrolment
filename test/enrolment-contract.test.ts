import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { enrolmentPath, updateEnrolmentStatusBody } from '../src/api/enrolments/contract';
import { checkInDetailsSchema } from '../src/models/enrolment/model';

const accepts = (body: unknown): boolean => checkInDetailsSchema.safeParse(body).success;

describe('PATCH …/check-in-details body', () => {
  const answers = {
    countryOfResidence: 'AUS',
    firstLanguage: 'en',
    yearsOfEnglishEducation: 12,
    resultCountry: 'USA',
  };
  /** The answers with one field replaced */
  const answersWith = (field: string, value: unknown) => ({
    ...answers,
    [field]: value,
  });
  it('accepts the four answers, with the years from 0 to 100', () => {
    assert.equal(accepts(answers), true);
    assert.equal(accepts(answersWith('yearsOfEnglishEducation', 0)), true);
    assert.equal(accepts(answersWith('yearsOfEnglishEducation', 100)), true);
    assert.equal(accepts(answersWith('firstLanguage', 'eng')), true);
  });

  it('rejects a missing answer and an unknown field', () => {
    for (const field of Object.keys(answers)) {
      assert.equal(accepts(answersWith(field, undefined)), false, field);
    }
    assert.equal(accepts(answersWith('status', 'CONFIRMED')), false);
  });

  it('rejects codes of another format and years that are not a whole non-negative number', () => {
    assert.equal(accepts(answersWith('countryOfResidence', 'AU')), false);
    assert.equal(accepts(answersWith('resultCountry', 'usa')), false);
    assert.equal(accepts(answersWith('firstLanguage', 'English')), false);
    assert.equal(accepts(answersWith('yearsOfEnglishEducation', -1)), false);
    assert.equal(accepts(answersWith('yearsOfEnglishEducation', 101)), false);
    assert.equal(accepts(answersWith('yearsOfEnglishEducation', 1.5)), false);
    assert.equal(accepts(answersWith('yearsOfEnglishEducation', '12')), false);
  });
});

describe('enrolment path and status body', () => {
  it('takes a uuid as the enrolment id', () => {
    assert.equal(enrolmentPath.safeParse({ enrolmentId: 'd68d5a42-05f5-4b3f-a6b3-2a64b7a83cdc' }).success, true);
    assert.equal(enrolmentPath.safeParse({ enrolmentId: '1' }).success, false);
  });

  it('accepts any known status and nothing else', () => {
    for (const status of ['IN_PROGRESS', 'CONFIRMED', 'COMPLETED']) {
      assert.equal(updateEnrolmentStatusBody.safeParse({ status }).success, true, status);
    }
    assert.equal(updateEnrolmentStatusBody.safeParse({ status: 'PAID' }).success, false);
    assert.equal(updateEnrolmentStatusBody.safeParse({}).success, false);
  });
});
