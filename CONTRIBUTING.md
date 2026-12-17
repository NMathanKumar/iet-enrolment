# How to work in this repository

These are the rules the code follows today. Please follow them when you add or change code.
If you change a rule, change this file in the same merge request.

## Before every commit

Run these five commands. All of them must pass.

```bash
npm run typecheck
npm run lint
npm test
npm run openapi
npx prettier --check src shared test infra tools README.md CONTRIBUTING.md
```

Three notes:

- `npm run openapi` writes the file `contracts/openapi.yaml` again. If the file changed, commit it.
- Prettier is not installed in the project yet, so `npx` downloads it.
- The pipeline runs the tests with `npm run test:coverage`. It is `npm test` that also writes `coverage/lcov.info`
  for SonarQube.

The tests do not use AWS. If you did not try your change on a real stage, say so in the merge request.

## Where to find the correct answer

| Question                            | Look here                                                |
| ----------------------------------- | -------------------------------------------------------- |
| What must the service do?           | PRD 2.1, PRD 2.2 and the TD. The links are in the README |
| What does the API look like?        | The zod contracts in `src/api`                           |
| What does a stored record look like | `model.ts` and `repository.ts` of the model              |
| What are AWS resources called?      | `infra/environments/environment.common.ts`               |
| What is not built yet, and why?     | README, section "What is not built yet"                  |

Do not edit `contracts/openapi.yaml` by hand. It is made from the contracts.

`design/overview.md` is written by the Kiro agent. When your change makes it wrong, ask Kiro to follow
`design/kiro-instruction.md` and commit the new overview with the change.

Sometimes the code must be different from the PRD, the TD or the `docs/api-contracts` branch.
That is a decision, so write it down: add it to "Known differences" in the README and tell the owner of that document.

## API

### Paths

A path looks like this: `/{audience}/v{N}/{resource}`.

- The **audience** is the first part. It says who calls the route. It also decides if a token is needed.
  The list is in `Audience` of iet-cdk.
- Write path parts in kebab-case: `check-in-details`. Write parameters in camelCase: `{enrolmentId}`.
  The build fails if you do not.
- `test-takers` routes are about the signed-in user. Use `/me`. Never put a user id in the path.
- `development` routes need no token. Create the route and its lambda only outside prod:
  `if (config.stage !== Stage.PROD)`. Do not put anything there that a real user must not be able to do.

### Contracts

A contract is a set of zod schemas for one route: `body`, `path`, `query` and `response`.
Every handler gives its contract to `restApiHandler`.

- Use `z.strictObject` for requests. Then an unknown field gives a 400 error.
- Always add `response`. The generator fails without it.
- When the handler can answer 409, add `errors: [409]`. The spec gets the 409 response from it.
- The service checks every response with the `response` schema:
  - a field that is not in the schema is not sent;
  - a result that does not match the schema is still sent, and the problems go to the log as a warning.
- To show a schema by name in the spec, add `.meta({ id: 'PascalCase', description })`.
  Two different schemas must not have the same id. The generator fails if they do.
- Add `.describe(...)` to every field of a response. This text is the API documentation.
- Use zod formats: `z.iso.date()`, `z.iso.datetime()`, `z.uuid()`, `z.email()`. Do not write your own regex for them.
- Put a rule that needs two fields into `.superRefine`, and name the field in `path`.
  This rule also runs when a field has a wrong format, so check the fields before you use them.
- Some limits are not in the requirements. They only stop typing mistakes.
  Put such a limit in a named constant and say this in a comment.
- Never take from the body what the server already knows: the user, the email, dates, and the audit fields.

### Handlers

- Do not write types for the arguments or the result. They come from the contract.
- Take the user only from the access token. Use `getUserId(claims)`, `requireUserProfile(claims)` and
  `getAuditUserId(claims)`.
- If a record belongs to another user, answer 404, not 403. Then nobody learns that the record exists.
  See `requireEnrolmentOfProfile`.
- Throw errors with `BadRequest`, `NotFound`, `Conflict` or `ServiceUnavailable` from `src/helper/http-error.ts`.
  The message of a `ServiceUnavailable` (503) is shown to the client, so write it for the user, with no detail of the failure.
  Any other error becomes a 500 with a general message. The details go to the log, not to the client.
- Put a value into a named constant first, then use it. Do not put one call inside another:

  ```ts
  const auditUserId = getAuditUserId(claims);
  const profile = await requireUserProfile(claims);
  return createEnrolment(enrolment, auditUserId);
  ```

- If two handlers need the same check, write it once, in one function, with one error message.
- End each handler file with a `runLocally` example inside `if (import.meta.main)`. The example must have every
  required field. It runs only with `npm run local`: in a lambda `import.meta.main` is always false.

## Models

Each model has its own folder in `src/models`.

- `model.ts` has the zod schemas. The TypeScript types come from the schemas with `z.infer`.
  Do not write an interface for the same thing.
- `repository.ts` has the ElectroDB entity. Only this file talks to the table.
- Describe each thing one time. Some attributes are stored in two places, for example in a profile and in its copy
  inside an enrolment. Put them in `attributes.ts` and use them in both places. In zod, use `.pick()` and `.extend()`.
- Every record that a user can change has the audit fields. Add `auditAttributes` to the entity and `auditFields`
  to the schema. Both are in `src/models/audit.ts`. Give the audit user id to every write.
- Use one DynamoDB client: `client` from `src/models/dynamodb.ts`.
- An enrolment keeps a copy of the profile and of the product. This copy must be a real copy.
  A later change of the profile or the product must not change it.

### When you change a stored record

The service checks every response with the `response` schema. If you make a field required, old records without
that field are still returned, but without the field. The response then does not match the API description, and
the log gets a warning: `The response does not match the contract`.

Before you make a field required or rename it, decide what to do with the old records on every stage that has data:

- add the field to the old records, or
- keep the field optional.

Write your choice in the merge request.

## Shared code

`infra` builds the AWS resources. `src` is the code of the lambdas. They must not import each other.
If both need the same thing, put it in `shared/` and import it from there. The linter fails if you do not.

Why: an import runs the whole file. A file in `src` can read an environment variable or create an AWS client when
it is imported, and that breaks `cdk synth`. A file in `infra` brings the CDK library into the lambda.

So `shared/` has strict rules:

- Only constants, types and pure functions.
- No imports from `infra` or `src`. No AWS SDK and no CDK.
- Do not read `process.env` at the top of a file.

What is there today: the SSM parameters (`ssm.ts`), the `source` of the events (`events.ts`), the names the eligibility
check shares with the infra (`eligibility.ts`). The stages, the token
scopes and the names of the events come from `@idp-education/iet-cdk/contracts`: it is the only part of iet-cdk that
the lambdas may import, the rest brings in CDK. The linter fails if they import another part.

To read a secret in a lambda, add it to `SsmParameter` in `shared/ssm.ts`. The infra puts the name of the
parameter into the environment variable. The lambda calls `getParameterValue` from `src/helper/ssm.ts`.

## Infrastructure

- Every resource gets the IDP tags from `applyStackTags` of iet-cdk, with a `Name` of its own. You add
  only one tag by hand: `Classification` on a new data store (a table, a bucket), from `Classification` of
  iet-cdk. `sensitive` if it holds personal data.
- Add the name of a new lambda or table to `StageConfig.names`. This means two files: `types.ts` and
  `environment.common.ts`. Do not write the name inside other code.
- The full lambda name is `iet-enrolment-ms-{name}-{stage}`. It must be 64 characters or less, also for a personal
  stage.
- Give a lambda only the access it needs. Use `grantReadData` if it only reads.
- Run `npm run diff:dev` before a deploy and read the result. If you rename a construct id, AWS replaces the
  resource.
- Put values that differ per stage in `infra/environments/environment.{stage}.ts`, not in the code.

## Tests

Write tests for these things:

- **A contract.** What it accepts and what it rejects. Test both sides of every limit: the day before the 18th
  birthday and the birthday itself, 100 and 101.
- **A function that makes a decision.** For example `ageOn` and `buildEnrolment`.
- **The stack**, in `test/service-stack.test.ts`. Check the new lambdas, check if each new route needs a token, and
  check what must not exist in prod.

Tests must not call AWS. Do not call repositories in tests.

## Events

- The names of the events are in `IntegrationEvent` of iet-cdk, the `source` of this service is in
  `shared/events.ts`. The attributes of a row
  that go into the `payload` of its event are the `payload` of its `TableChangePipe` in `infra/parts`. When you
  change one, change `contracts/asyncAPI.yaml` too: the other teams read that file.
- No handler sends an event. An event about a change of a table comes from the stream of the table, through a
  `TableChangePipe`. Then a saved change always has its event.
- A listener must give the same result when it gets the same event twice: the bus can deliver an event more than
  once. Put the decision into a function of the model, like `acknowledgementChanges`, and test it.
- A listener throws when it can not use an event. Give its lambda a dead-letter queue, so the event is kept.
- Do not write personal data to the log of a listener: log the ids and the statuses.

## How to add a route

1. Add the schemas. The stored record goes to `src/models/{model}/model.ts`. The request goes to
   `src/api/{area}/contract.ts`.
2. Add the attributes and the function in `repository.ts`.
3. Write the handler in `src/api/{area}/`. Add `response` to its contract.
4. Add the lambda name to `StageConfig.names`. Then add the `AppFunction`, its access to the tables, and
   `api.addRoute` in `infra/parts`.
5. Write the tests: the contract and the stack.
6. Run `npm run openapi`.
7. Update the README: the table of resources, the list of routes, the `curl` examples, and "What is not built yet".

## Code style

The README explains the formatting, in the section "Code style". There are more rules:

- Write comments as JSDoc: `/** … */`. Write them in English. Say why the code does something, not what it does.
- The code is ESM. Use `import`, `import.meta.dirname` and `import.meta.main`. Do not use `require`, `__dirname`
  or `module`.
- Do not write an `enum`: the type-check fails on one (`erasableSyntaxOnly`). Write an `as const` object and a type
  with the same name. `Stage.DEV` and `stage: Stage` then read the same as with an enum:

  ```ts
  export const Stage = { DEV: 'dev', PROD: 'prod' } as const;
  export type Stage = (typeof Stage)[keyof typeof Stage];
  ```

- Put the main exported thing at the top of the file and the small helpers below it.
- Delete code that is no longer used.
- Mark code that must go away later with `TECH DEBT (MSP-…)` in its JSDoc, with the ticket and the reason.
  Keep such code in one place, like `src/payments/stripe`, and say in the README how to remove it.

## Git

- Name a branch `feat/MSP-{ticket}-{short-name}`. Start it from `develop`.
- Write the commit message like this: what you changed, then the ticket of the branch.
  Example: `add check-in details and the development status tool ticket: MSP-2668`.
- One commit is one finished step. It passes all the checks from the top of this file.
- Commit `contracts/openapi.yaml` together with the change that caused it.
- Never commit secrets or keys. The `.env` file stays on your machine.
