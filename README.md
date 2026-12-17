# iet-enrolment-ms

This is the **Enrolment microservice** of IDP English Test (IET). It is the backend of the Test Taker Portal.

It does two jobs:

- it keeps the **profile** of a test taker;
- it keeps the **enrolments** of a test taker. An enrolment means "this person signed up for this test".

It is built with AWS CDK v2 and TypeScript. The layout is the same as in
[iet-shared-service](../iet-shared-service): the infrastructure is in `infra/`, the lambda code is in `src/`.
What every IET service has in common (the stages, the names, the tags, `AppFunction`, `Api`) comes from
[`@idp-education/iet-cdk`](../iet-cdk).

Documents:

- [SD: MVP - Test Taker Experience](https://idpchange.atlassian.net/wiki/spaces/ID1/pages/4372004865) — the approved
  design. It says that one service owns both the profile and the enrolment.
- [TD: MVP - Enrolment Microservice](https://idpchange.atlassian.net/wiki/spaces/ID1/pages/5273157664) — the
  technical design of this service.
- [CONTRIBUTING.md](CONTRIBUTING.md) — the rules for changing this repository.

The payment goes through Stripe, and this service calls Stripe itself. That is technical debt.
See [Payments](#payments).

## What this service creates

The names below are for the `dev` stage.

| Type             | Name                                                      | What it is for                                                                    |
| ---------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------- |
| DynamoDB table   | `iet-enrolment-ms-user-profiles-v2-dev`                   | Profiles. The key is `id`. The index `sub-index` finds a profile by Cognito `sub` |
| DynamoDB table   | `iet-enrolment-ms-enrolments-dev`                         | Enrolments. The key is `id`. The index `userProfileId-index` finds them by user   |
| DynamoDB table   | `iet-enrolment-ms-catalogue-dev`                          | Products and their prices in one table. It is created empty                       |
| Lambda           | `iet-enrolment-ms-get-testTakerMe-v1-dev`                 | `GET /test-takers/v1/me`                                                          |
| Lambda           | `iet-enrolment-ms-post-testTakerMe-v1-dev`                | `POST /test-takers/v1/me`                                                         |
| Lambda           | `iet-enrolment-ms-put-testTakerMe-v1-dev`                 | `PUT /test-takers/v1/me`                                                          |
| Lambda           | `iet-enrolment-ms-delete-testTakerMe-v1-dev`              | `DELETE /test-takers/v1/me`                                                       |
| Lambda           | `iet-enrolment-ms-post-testTakerMeEnrolment-v1-dev`       | `POST /test-takers/v1/me/enrolments`                                              |
| Lambda           | `iet-enrolment-ms-get-testTakerMeEnrolments-v1-dev`       | `GET /test-takers/v1/me/enrolments`                                               |
| Lambda           | `iet-enrolment-ms-patch-testTakerMeCheckInDetails-v1-dev` | `PATCH /test-takers/v1/me/enrolments/{enrolmentId}/check-in-details`              |
| Lambda           | `iet-enrolment-ms-patch-enrolmentStatus-v1-dev`           | `PATCH /development/v1/enrolments/{enrolmentId}/status`. Not created in prod      |
| Lambda           | `iet-enrolment-ms-post-testTakerMePayment-v1-dev`         | `POST /test-takers/v1/me/enrolments/{enrolmentId}/payments`                       |
| Lambda           | `iet-enrolment-ms-post-stripeWebhook-v1-dev`              | `POST /webhooks/v1/stripe`. Technical debt                                        |
| Lambda           | `iet-enrolment-ms-process-stripeEvents-v1-dev`            | Takes the Stripe events from the queue and changes the payment. Technical debt    |
| Lambda           | `iet-enrolment-ms-get-products-v1-dev`                    | `GET /public/v1/products`                                                         |
| Lambda           | `iet-enrolment-ms-get-health-v1-dev`                      | `GET /public/v1/health`                                                           |
| Lambda           | `iet-enrolment-ms-on-integrationEvent-v1-dev`             | A test listener. It writes every event of the integration bus to the log          |
| Lambda           | `iet-enrolment-ms-on-enrolmentAcknowledged-v1-dev`        | Reads `EnrolmentAcknowledged` and confirms the enrolment                          |
| REST API         | `iet-enrolment-ms-api-gateway-dev`                        | All the routes above                                                              |
| SQS queue        | `iet-enrolment-ms-stripe-events-dev`                      | The Stripe events between the webhook and the lambda that processes them          |
| SQS queue        | `iet-enrolment-ms-stripe-events-dlq-dev`                  | The Stripe events that the lambda failed on 5 times                               |
| EventBridge rule | `iet-enrolment-ms-integration-events-to-logger-dev`       | Sends the events of the integration bus to the test listener                      |
| EventBridge rule | `iet-enrolment-ms-enrolment-acknowledged-to-listener-dev` | Sends `EnrolmentAcknowledged` of the integration bus to its listener              |
| EventBridge pipe | `iet-enrolment-ms-enrolment-changed-dev`                  | Sends every change of the enrolment table to the bus as `EnrolmentChanged`        |
| SQS queue        | `iet-enrolment-ms-enrolment-changed-dlq-dev`              | The changes that the pipe could not send                                          |
| SQS queue        | `iet-enrolment-ms-enrolment-acknowledged-dlq-dev`         | The `EnrolmentAcknowledged` events that the listener failed on                    |

The profile table and the enrolment table have a stream (`NEW_IMAGE`). The pipe reads the stream of the enrolment
table. Nothing reads the stream of the profile table yet.

### The Stripe parameters

The stack does not create the Stripe parameters, so no key is in the repository. It only gives the lambdas their
names and the right to read them.

**The three parameters must be in SSM before the first deploy of a stage:**

| SSM parameter                                           | Type           | Value                                       |
| ------------------------------------------------------- | -------------- | ------------------------------------------- |
| `/iet/{env}/enrolment-ms/stripe/secret-key`             | `SecureString` | The secret key of the Stripe account        |
| `/iet/{env}/enrolment-ms/stripe/publishable-key`        | `String`       | The publishable key of the Stripe account   |
| `/iet/{env}/enrolment-ms/stripe/webhook-signing-secret` | `SecureString` | The signing secret of our webhook in Stripe |

`{env}` is the stage, or your owner name on the personal stage. Someone who may write to SSM in that account must
add them:

```bash
aws ssm put-parameter --type SecureString --name "/iet/$ENV/enrolment-ms/stripe/secret-key" --value "sk_..."
```

On dev the parameters are there already. The stack created them when the test keys were in the code, and it left
them in SSM when it stopped: they are plain `String` parameters there. Never put a key into the code.

Only the payment lambda, the webhook lambda and the lambda behind the queue of Stripe events may read them.

### Adding the webhook in Stripe

Every stage needs its own webhook in Stripe. Do this once, after the first deploy. You need the
[Stripe CLI](https://docs.stripe.com/stripe-cli) and the secret key of the Stripe account.

1. Add the webhook. `$BASE` is the URL of the API, see [Check after a deploy](#check-after-a-deploy).

   ```bash
   stripe webhook_endpoints create \
     --api-key "<the Stripe secret key>" \
     --url "$BASE/webhooks/v1/stripe" \
     --enabled-events checkout.session.completed \
     --enabled-events checkout.session.expired \
     --enabled-events payment_intent.payment_failed \
     --description "iet-enrolment-ms $ENV"
   ```

2. Copy `secret` from the answer. It starts with `whsec_`. Stripe shows it only once.
3. Save it as the webhook signing secret: put it into the SSM parameter by hand. The lambda reads it on its
   next cold start.

   ```bash
   aws ssm put-parameter --type SecureString --overwrite \
     --name "/iet/$ENV/enrolment-ms/stripe/webhook-signing-secret" --value "whsec_..."
   ```

4. Check it: pay with the test card `4242 4242 4242 4242`. The payment of the enrolment becomes `COMPLETED`.
   With a wrong secret the webhook answers 400, and Stripe shows the failed calls on the page of the webhook.
   Then try the declined test card `4000 0000 0000 0002` on another enrolment: its payment becomes `FAILED`.

A webhook that was added before `payment_intent.payment_failed` was in this list does not send it. Add the event to
it on its page in the Stripe dashboard, or with `stripe webhook_endpoints update`. The signing secret stays the same.

## What it takes from the shared stack

The shared stack (`iet-shared-service`) owns the Cognito user pools and the integration bus. It saves their ids in
SSM parameters. This service reads the parameters when it is deployed. It does not create these resources.

| SSM parameter (`/iet/{env}/shared-service/...`) | What this service uses it for                                         |
| ----------------------------------------------- | --------------------------------------------------------------------- |
| `consumer-user-pool-id`                         | To check the token of a test taker, and to read the email of the user |
| `integration-event-bus-arn`                     | To send events to the bus, and to connect the listeners to it         |

A personal stack reads the parameters of the shared stack with the same owner: `/iet/<owner>/shared-service/...`.
So deploy your own copy of the shared stack first.

## Folders

```
infra/
├── app.ts                  the start: reads the stage and creates the stack
├── service-stack.ts        puts the parts together
├── utils.ts                the purchase limit of the lambdas that check it
├── environments/           settings per stage: common, personal, dev, sit, uat, prod
├── parts/
│   ├── user-profiles.ts    the profile table, its four lambdas and routes
│   ├── enrolments.ts       the enrolment table, its lambdas and routes
│   ├── products.ts         the catalogue table, its lambda and route
│   ├── stripe-parameters.ts the names of the Stripe SSM parameters and the right to read them
│   ├── health.ts           the health check lambda and route
│   ├── payments.ts         the payment lambda, the Stripe webhook lambda and their routes
│   ├── enrolment-events.ts the pipe that sends EnrolmentChanged, the listener of EnrolmentAcknowledged
│   └── event-listener.ts   the test listener of the integration bus
└── constructs/             building blocks used by the parts
contracts/                  the OpenAPI description (generated) and the AsyncAPI description
shared/                     what both infra and src need: the SSM parameters, the source of the events
src/
├── api/                    the handlers and their contracts, and rest-api-wrapper.ts
├── payments/stripe/        the only code that calls Stripe. Technical debt
├── events/                 the events: their contract, the step of the pipe, the listeners
├── helper/                 auth, environment variables, SSM parameters, logger, errors, local run
└── models/                 one folder per model, plus shared files
test/                       the tests
tools/                      the generators of the OpenAPI and of the technical design, small scripts, the git hooks
.kiro/                      the Kiro hook and the MCP server that keep the page of the service in Confluence up to date
design/                     the generated technical design, the overview and the instruction of the Kiro agent
```

Inside a model folder (`src/models/user-profile`, `enrolment`, `product`):

- `model.ts` — zod schemas. The TypeScript types and the API responses come from them.
- `repository.ts` — the ElectroDB entity and all the code that talks to the table.
- `attributes.ts` — attributes that two entities share.

Shared files in `src/models`: `audit.ts` (who changed a record and when), `dynamodb.ts` (the DynamoDB client),
`users.model.ts` (reads the email from Cognito).

## Routes

The first part of a path is the **audience**. It says who calls the route and if a token is needed.

| Audience      | Who calls it         | Token                              |
| ------------- | -------------------- | ---------------------------------- |
| `test-takers` | A signed-in user     | Yes, from the consumer user pool   |
| `public`      | Anyone               | No                                 |
| `webhooks`    | Stripe               | No. The handler checks a signature |
| `development` | Developers, not prod | No                                 |

The service takes the user only from the token (the `sub` claim). That is why the paths say `me` and never have a
user id. The token has no email, so the service reads the email from the user pool.

| Method   | Path                                                           | What it does                                                     |
| -------- | -------------------------------------------------------------- | ---------------------------------------------------------------- |
| `GET`    | `/test-takers/v1/me`                                           | Returns my profile                                               |
| `POST`   | `/test-takers/v1/me`                                           | Creates my profile                                               |
| `PUT`    | `/test-takers/v1/me`                                           | Changes my gender and `hasSeenGuide`. Other fields cannot change |
| `DELETE` | `/test-takers/v1/me`                                           | Asks to delete my account                                        |
| `POST`   | `/test-takers/v1/me/enrolments`                                | Creates an enrolment for a product                               |
| `GET`    | `/test-takers/v1/me/enrolments`                                | Returns my enrolments, the newest first                          |
| `PATCH`  | `/test-takers/v1/me/enrolments/{enrolmentId}/check-in-details` | Saves my check-in answers                                        |
| `POST`   | `/test-takers/v1/me/enrolments/{enrolmentId}/payments`         | Starts the payment of my enrolment                               |
| `POST`   | `/webhooks/v1/stripe`                                          | Stripe tells the result of a payment. Technical debt             |
| `PATCH`  | `/development/v1/enrolments/{enrolmentId}/status`              | Sets the status of any enrolment. Not in prod                    |
| `GET`    | `/public/v1/products`                                          | Returns the products with their prices                           |
| `GET`    | `/public/v1/health`                                            | Says that the service is alive                                   |

Errors you can get:

| Code | When                                                                                                                                                     |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400  | The request does not match the contract. The body lists every problem in `errors`                                                                        |
| 401  | There is no token, or the token is not valid                                                                                                             |
| 404  | I have no profile yet. Or the enrolment does not exist, or it belongs to another user                                                                    |
| 409  | I already have a profile. Or the enrolment is paid. Or I bought too many tests. Or my IP address is refused: see [Eligibility check](#eligibility-check) |
| 422  | The body is not valid JSON                                                                                                                               |
| 500  | A problem in the service. The details are in the log                                                                                                     |
| 503  | The eligibility check could not decide (`code` `ELIGIBILITY_CHECK_UNAVAILABLE`): IPQS or SSM did not answer                                              |

The full description of the API is in `contracts/openapi.yaml`.

### Creating a profile

`POST /test-takers/v1/me` needs these fields:

- `givenName`, `familyName`, `dateOfBirth`;
- `termsAccepted: true` and `termsVersion`. This is the consent to the terms. `termsVersion` is the version of the
  terms that the client showed to the user.

`gender` and `hasSeenGuide` are optional. `hasSeenGuide` is a flag (`true` or `false`) that the client sets after the
test taker has seen the guide. The service only keeps it. `PUT` can change it later.

If the test taker is **under 18** on the day of the request, the body must also have `guardian`. This is the parent
or guardian: `name`, `dateOfBirth`, `email`, `relationship`, `termsAccepted`, `termsVersion`.
If the test taker is 18 or older, the body must not have `guardian`.

The request is flat, but the profile keeps these fields in two places:

- `agreements`: a list of what was accepted. `termsVersion` becomes one item: `type` (`TERMS_AND_CONDITIONS`),
  `version` and `acceptedOn`, the time that the service adds. The guardian has their own list. A new document
  will be a new type in this list.
- `preferences`: the settings that the client keeps for the user. `hasSeenGuide` is there. `PUT` writes only the
  preference it gets, the others stay as they are.

A test taker cannot change the name, the date of birth or the email with `PUT`. Such a change goes to the IDP admin
(PRD 2.1).

### Deleting an account

`DELETE /test-takers/v1/me` does not delete anything. It only saves the date of the request in
`deletionRequestedOn`. If you call it again, the first date stays.

### Enrolments

- `POST /test-takers/v1/me/enrolments` needs only `productId`. The price is always the price for `AUS` for now.
  The new enrolment has the status `IN_PROGRESS`.
- Every `POST` makes a new enrolment, also when I already have one for the product that is not paid. To go on
  with a started purchase, the client takes the enrolment from `GET /test-takers/v1/me/enrolments` and starts its
  payment.
- **The purchase limit.** I can buy at most 5 tests in any 30 days, whatever the product (MSP-2772). The 30 days
  are the 30 × 24 hours before the request, not a calendar month. A test counts from the moment its payment is
  completed, also when it was taken or never used. Over the limit `POST` answers 409 with a code and the moment
  the next purchase is possible, when the oldest of the five leaves the window:

  ```json
  {
    "title": "Test purchase limit reached",
    "message": "You've reached the limit of 5 test purchases within 30 days. You can purchase another test from {nextEligibleAt}.",
    "code": "PURCHASE_LIMIT_REACHED",
    "nextEligibleAt": "2026-03-31T10:00:00.000Z"
  }
  ```

  The client decides by `code`. Before showing the message it replaces the placeholder `{nextEligibleAt}` with
  the date of `nextEligibleAt` as DD/MM/YYYY in the time zone of the test taker. The payment route
  checks the limit too, see [Payments](#payments). The numbers are `purchaseLimit` in the stage
  config (`infra/environments`): the two lambdas that check the limit get them as the environment variables
  `PURCHASE_LIMIT_COUNT` and `PURCHASE_LIMIT_WINDOW_DAYS`.

- The enrolment keeps a copy of the profile, the product and the price. A later change of the profile or the
  catalogue does not change this copy.
- The check-in answers are `countryOfResidence`, `firstLanguage`, `yearsOfEnglishEducation` (0 to 100) and
  `resultCountry`. If you send them again, the new answers replace the old ones.
- The status can be `IN_PROGRESS`, `CONFIRMED` or `COMPLETED`. A payment does not change it: a paid enrolment is
  still `IN_PROGRESS`. The development route can set any status by hand.
- When the payment is completed, the service saves the **test window** in `testWindow`: `opensOn` is that moment
  (the same as `payment.receivedOn`), `closesOn` is 21 days later (MSP-2774). So a paid enrolment has its window
  while it is still `IN_PROGRESS`. The window is set once. A later change of the status does not move it or remove
  it.
- `CONFIRMED` means that SpeakNow has received a paid enrolment. The service sets it when it reads
  `EnrolmentAcknowledged`, see [Events](#events). The development route can set it by hand. `CONFIRMED` opens the
  test window only for an enrolment that has none: one that was confirmed by hand, or paid before the payment
  opened the window.
- A confirmed enrolment has `acknowledgement`: what SpeakNow answered in `EnrolmentAcknowledged`. Its `testUrl`
  is the link where the test taker takes the test, and the portal opens it. `externalSystemId` is the id of the
  enrolment at SpeakNow. An enrolment that the development route confirmed by hand has no acknowledgement.
- An enrolment can have a `payment`: the provider, the status (`PENDING`, `COMPLETED` or
  `EXPIRED`, and `FAILED` after a declined card), the amount, the currency, the ids from the provider, when it was
  started, and the provider event that set the status. See [Payments](#payments).

### Payments

The test taker pays in the embedded checkout of Stripe, inside our page. Card data never reaches this service.

1. The client calls `POST /test-takers/v1/me/enrolments/{enrolmentId}/payments`. There is no body.
2. The service creates a Stripe Checkout Session. The amount and the currency are the price saved in the enrolment,
   so the client cannot change them. The session lives 35 minutes and takes cards only. The checkout has a field
   for a promotion code of the Stripe account.
3. The service saves `payment` with the status `PENDING` and `createdOn`. It returns
   `enrolmentId`, `checkoutSessionId`, `clientSecret`, `publishableKey` and `status`.
   The client gives `clientSecret` and `publishableKey` to Stripe.js.
4. After the payment Stripe sends the browser to `/purchase/return?session_id=...` of the frontend that started
   the checkout: the `Origin` of the call, when the stage allows it (`api.allowedOrigins` in the stage config). So a
   frontend on `http://localhost:5173` gets the browser back on dev. For any other caller it is the portal of the
   stage (`testTakerPortalUrl`). A checkout that is open keeps the address it was started with.
5. Stripe calls `POST /webhooks/v1/stripe` with what happened. The route checks the signature, puts the event into
   the queue `iet-enrolment-ms-stripe-events-dev` and answers 200. It does nothing else, so Stripe gets its answer
   fast.
6. The lambda behind the queue saves the result:

| Stripe event                    | `payment.status` | The enrolment                             |
| ------------------------------- | ---------------- | ----------------------------------------- |
| `checkout.session.completed`    | `COMPLETED`      | Stays `IN_PROGRESS`, gets its test window |
| `checkout.session.expired`      | `EXPIRED`        | Stays `IN_PROGRESS`                       |
| `payment_intent.payment_failed` | `FAILED`         | Stays `IN_PROGRESS`                       |

With the status the service saves the event: `eventId`, `eventType`, `receivedOn` and `paymentIntentId`.

The page that Stripe returns the browser to must not trust the URL. The payment is done only when
`payment.status` is `COMPLETED`, so the client reads the enrolment again.

An enrolment has one open checkout. While the checkout of an earlier call is open, the payment route returns it
again with the same `clientSecret` and changes nothing, so the client can go on with it after a refresh. A new
checkout starts only after that one expired. For a paid enrolment the route answers 409, also when Stripe has
the money but its event has not come yet.

The route checks the [purchase limit](#enrolments) before it starts a checkout: enrolments that are not paid do
not count, so a test taker can have more of them than the limit lets them pay for. Over the limit it answers 409
with the code `PURCHASE_LIMIT_REACHED` and starts nothing at Stripe.

**A promotion code** is entered in the checkout. The codes live in the Stripe account, this service keeps none.
A code of 100% leaves nothing to pay: Stripe completes the checkout without a payment intent and sends
`checkout.session.completed`, so the payment becomes `COMPLETED` and has no `paymentIntentId`. The price saved in
the enrolment stays the full price: the discount is not saved.

**A declined card** makes the payment `FAILED`. `FAILED` is not the end. The checkout shows the problem and stays
open, so the test taker can try another card in the same checkout. Then the payment becomes `COMPLETED`. If nobody
pays, the checkout expires and the payment becomes `EXPIRED`. The client can also start a new checkout for a
`FAILED` payment. The service does not keep the reason of the refusal: the checkout shows it to the test taker.

The events can come in any order. A `FAILED` that comes after `COMPLETED` or after `EXPIRED` changes nothing.

What protects the result:

- **The signature.** The webhook checks the `Stripe-Signature` header against the body as Stripe sent it.
  A wrong signature gives 400.
- **A second look.** For a completed checkout the service asks Stripe through its API if the session is paid and if
  it belongs to this enrolment. Only then the payment becomes `COMPLETED`. A refused payment does not name its
  checkout, so the service asks Stripe for it.
- **Repeated events.** In the table the payment keeps the ids of all the events that changed it (`eventIds`). An
  event whose id is there changes nothing. The id is saved in the same write as the change, so there is no moment
  when one is saved and the other is not. This is the store of event ids that MSP-2320 asks for; there is no table
  for it. The list is for the service only: the API does not return it.
- **Late events.** Nothing follows `COMPLETED`. An event of an older checkout session is ignored.
- **Two events at once.** The write checks that the payment is still of the same checkout and still has the same
  last event. If a second event or a new checkout came in between, the event fails and the queue delivers it again.
- **A failure of ours.** An event that the lambda fails on goes back to the queue and is tried again, 5 times in
  all. Then it goes to the dead-letter queue `iet-enrolment-ms-stripe-events-dlq-dev` and stays there for 14 days.
  Fix the cause, then send the messages back with "Start DLQ redrive" in the SQS console. There is no alarm on
  the queue yet.

The webhook answers 200 for an event it does not use. Any other answer makes Stripe send the event again for days.
It answers 500 only when it could not put the event into the queue. An event for an enrolment that the service
cannot find changes nothing; the log gets a warning.

The queues hold the events as Stripe sent them, with the email of the payer. They are encrypted and tagged
`sensitive`.

**Technical debt.** The SD gives Stripe to a separate Stripe Payment Service. Until it exists, this service calls
Stripe itself. All of that code is in `src/payments/stripe`, and it is marked `TECH DEBT (MSP-2320)`.
[What is left](#payments-what-is-left) says how to remove it.

### Eligibility check

Before `POST /test-takers/v1/me/enrolments` saves anything, the service looks up the IP address of the caller in
IPQS (IPQualityScore). This is the eligibility check of the SD. Nothing is saved and no payment is started, so
nobody is charged.

| Result                                                | Answer                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------- |
| Fraud score above 90, a flag of the SD, a data center | 409, `code` `VPN_OR_PROXY_DETECTED`, the message of PRD 2.2               |
| The country is not in the list of countries           | 409, `code` `COUNTRY_NOT_AVAILABLE`, the message of PRD 2.2               |
| IPQS could not be asked                               | 503, `code` `ELIGIBILITY_CHECK_UNAVAILABLE`, a message for the test taker |
| SSM could not be read (throttled, a timeout, a 5xx)   | The same 503                                                              |
| The key or the list is not in SSM, or is empty        | The check is skipped, the enrolment is created, the log has an error      |

- **The flags** are `vpn`, `active_vpn`, `tor`, `active_tor`, `proxy`, `bot_status`, `frequent_abuser`,
  `high_risk_attacks`, `is_crawler` and `security_scanner`. `connection_type` `Data Center` is refused too.
- **The address** is `requestContext.identity.sourceIp` of API Gateway. `X-Forwarded-For` is not used: the caller writes
  that header, so a VPN user could give any address with it.
- **The country** is the `country_code` of IPQS. The list is the SSM parameter `eligibility/supported-countries`:
  ISO 3166-1 alpha-2 codes separated by commas, for example `AU,NZ,GB`. The prices use alpha-3 (`AUS`): the two lists
  are not connected yet, see [Known differences](#known-differences).
- **When the check could not decide:** IPQS did not answer in 3 seconds, answered with an error, had no fraud score or
  no country, the request had no IP address, or SSM did not answer (throttling, a timeout, a 5xx). The check is
  fail-closed: a check that did not decide lets nobody pass, and the test taker gets a 503 and can try again. The SD
  leaves fail-open or fail-closed open (risk R13); there is no setting for it.
- **A stage that is not set up.** When the key or the list of countries is not in SSM (`ParameterNotFound`), or its
  value is empty, the check is skipped: the test taker passes and the log gets an error with the name of the
  parameter. A personal stack or a new stage can sell tests without the parameters. On a stage that sells for real
  this must not happen, so put an alarm on that log line. A parameter that SSM refuses to give (no right to read)
  is still a 500. With the key but without the list, a VPN is still refused: only the country check is skipped.
- **The cache.** A lambda instance keeps the answer of IPQS for an address for `eligibility.cacheSeconds` (300). A
  failure is not kept. Only the answer is kept, in memory: the address is not saved anywhere.
- **The parameters** (the key and the list of countries) are kept by a lambda instance for 2 minutes
  (`PARAMETER_CACHE_MS` in `src/eligibility/parameters.ts`). A new list or a rotated key works within 2 minutes, with
  no deploy.
- **The order** is the one of the SD: the IP address, the country, the purchase limit, then the save. The profile and
  the product are checked first, so a call that is a 404 anyway does not cost a paid lookup in IPQS.
- **The log** has the fraud score and the country, never the address and never the answer of IPQS. This code does not
  write the address. The request log (`EVENT:`) has `requestContext.identity.sourceIp`, and `redactPii: true` of the
  stage config masks it: keep it `true` on every stage that turns the check on. The URL of IPQS has the API key, so
  it is never logged and never put into an error.

The check is always on, and it works on a stage only when the two parameters are in SSM. Make them by hand on every
stage that sells tests:

```bash
aws ssm put-parameter --type SecureString --name "/iet/$ENV/enrolment-ms/eligibility/ipqs-api-key" --value "<key>"
aws ssm put-parameter --type String --name "/iet/$ENV/enrolment-ms/eligibility/supported-countries" --value "AU,NZ,GB"
```

The fraud score threshold, the time of the cache and the address of IPQS (`ipqsUrl`) are `eligibility` in `infra/environments/environment.common.ts`.
Only the lambda of `POST /test-takers/v1/me/enrolments` gets the check and may read these two parameters. The code is
in `src/eligibility`: `ipqs.ts` is the only file that talks to IPQS.

### Events

The service talks to the other services through the shared integration bus. The format of the events is in
[contracts/asyncAPI.yaml](contracts/asyncAPI.yaml). The `detail` of every event is
`{ metadata, payload }`.

**It sends `EnrolmentChanged`** for every created or changed enrolment. A pipe reads the stream of the
enrolment table and puts the event on the bus. There is no lambda in between: the input template of the pipe
makes the event from the record of the stream. The `payload` has the attributes listed in `ENROLMENT_PAYLOAD`
(`infra/parts/enrolment-events.ts`), the `metadata` comes from the record of the stream. No handler sends an event
itself, so a change can not be saved without its event. The shared stack forwards this event to SpeakNow only
when the identity of the test taker is verified (`identityVerification.status` is `VERIFIED`).

A template has no conditions and no loops. So the event differs from the API in three ways:

- An attribute that the enrolment does not have yet is in the event as an empty string. An unpaid enrolment has
  `payment` with empty values.
- `payment.amount` and `checkInDetails.yearsOfEnglishEducation` are strings (`"89"`), because an enrolment can be
  without them. `product.fee.basePrice` is a number.
- `userProfile.guardianDetails` is not in the event: it has a list.

**It reads `EnrolmentAcknowledged`**: SpeakNow says it has received an enrolment and gives the link of the
test (`payload.testUrl`, an https link). `payload.externalSystemId` is the id of our enrolment, `payload.id` is the
id of the enrolment at SpeakNow. Then:

| The enrolment                         | What happens                                                        |
| ------------------------------------- | ------------------------------------------------------------------- |
| `IN_PROGRESS` and paid                | It becomes `CONFIRMED` and gets `acknowledgement`. Its window stays |
| Not paid                              | Nothing. The log gets a warning when it is `IN_PROGRESS`            |
| `CONFIRMED`, the same link            | Nothing: a repeated event. No new event is sent                     |
| `CONFIRMED`, another link             | Only `acknowledgement` changes. The status and the test window stay |
| `COMPLETED`                           | Nothing                                                             |
| It does not exist                     | The listener fails, the event goes to the dead-letter queue         |
| The event does not match the contract | The listener fails, the event goes to the dead-letter queue         |

So the way of a purchase is: the payment makes `payment.status` `COMPLETED` and opens the test window →
`EnrolmentChanged`, with `testWindow` → the identity is verified → `EnrolmentChanged` → SpeakNow →
`EnrolmentAcknowledged` → the enrolment is `CONFIRMED` →
`EnrolmentChanged` again, now with the link of the test. The email that confirms the enrolment must follow this
last event, not the payment.

What happens when something fails:

- **The pipe** tries a change 3 times. Then it puts the position of the change in the stream into
  `iet-enrolment-ms-enrolment-changed-dlq-dev` and goes on with the next change. Nothing checks the event against
  the contract: the pipe sends what the template gives.
- **The listener** is tried 2 more times by Lambda. Then the event goes to
  `iet-enrolment-ms-enrolment-acknowledged-dlq-dev`. Both queues keep a message for 14 days. There is no alarm on
  them yet.

### Who changed a record

Profiles and enrolments have four audit fields: `createdOn`, `modifiedOn`, `createdBy` and `modifiedBy`.

`createdBy` and `modifiedBy` look like `{user pool id}:{sub}`. Both parts come from the token.
A change made with a development route has `modifiedBy = development`, because there is no token.
A change that Stripe reported has `modifiedBy = payment-provider`.
A change that follows an event of SpeakNow has `modifiedBy = speak-now`.

### Contracts

Every handler has a contract. A contract is a set of zod schemas: `body`, `path`, `query` and `response`.
The handler gives it to `restApiHandler`. The contract is used for four things:

1. **To check the request.** A wrong request gets a 400. The body has a list with one message per problem:
   `{"errors": ["guardian.email: Invalid email address", "Unrecognized key: \"sub\""]}`.
   Every other error has one message: `{"message": "No such enrolment"}`.
2. **To give types to the handler.** Handlers do not write types for their arguments or result.
3. **To check the response.** A field that is not in the `response` schema is not sent. A result that does not
   match the schema is still sent, without the unknown fields. The problems go to the log as a warning:
   `The response does not match the contract`.
4. **To build the API description.** `npm run openapi` writes `contracts/openapi.yaml` from the contracts.

### The technical design

`npm run td` writes `design/technical-design.md`. It is the content of the page of this service in Confluence
(IT Design → Services), and it has the four sections of that page:

| Section             | Where it comes from                                                                |
| ------------------- | ---------------------------------------------------------------------------------- |
| Physical Data Model | The tables of the stack and the ElectroDB entities in `src/models/*/repository.ts` |
| OpenAPI             | `contracts/openapi.yaml`                                                           |
| AsyncAPI            | `contracts/asyncAPI.yaml`                                                          |
| Infrastructure      | The template of the dev stack, built without a deploy and without AWS              |

Do not edit the file by hand. Change the code, run `npm run td` and commit the file with the change: the
pipeline fails when the file is out of date. A new repository goes into `REPOSITORY_FILES` of
`tools/generate-td.ts`, and its entity must be exported. The file never has the value of an SSM parameter.

#### The overview and the page in Confluence

The page of the service has two parts. `design/technical-design.md` is built by the script. `design/overview.md`
is written by the Kiro agent: what the service does, how a test is bought, and how the service connects to the
other services. The agent reads the other repositories for it when their folders are next to this one.

Kiro works on the machine of a developer, with the Atlassian login of that developer. There are no tokens.

1. `npm install` turns on the git hooks of `tools/git-hooks`.
2. After a `git pull` on `develop` that changed the code or the design, the `post-merge` hook creates the marker
   file `.kiro/technical-design-changed` with the commit before the pull. A `git pull --rebase` does not run this
   hook.
3. When a chat starts in Kiro, the hook `.kiro/hooks/update-technical-design.json` finds the marker and gives the
   agent the instruction `design/kiro-instruction.md`.
4. The agent reads what changed since that commit and updates the overview when the changes make it wrong.
5. The agent puts both files on the page, only when the page differs from them. Then it deletes the marker.

Review a change of the overview like code. When the agent changes it on `develop`, the change is not committed:
put it into a merge request.

The Atlassian MCP server is in `.kiro/settings/mcp.json`. The first time, Kiro opens the browser to sign in. The
config approves no tool, so Kiro asks you before it writes to Confluence.

To run it by hand, ask Kiro to follow `design/kiro-instruction.md`. To turn the git hooks off, run
`git config --unset core.hooksPath`. The next `npm install` turns them on again.

## Logs and tracing

- Every log line of a request starts with `correlationId=`. The value is the `X-Correlation-ID` header of the
  request. If there is no header, it is the request id of API Gateway. The response returns it in the same header.
- Personal data is hidden in the logs on every stage except dev and personal.
- API Gateway writes an access log on the shared stages. A personal stack has none: the access log needs a role
  that only a shared `iet-shared-service` stack sets for the account. The lambdas log every request there too.
- The `Authorization` and `Cookie` headers are never written to the log.
- X-Ray traces the API and the lambdas.

## Code style

The rules for contracts, models, handlers, infrastructure, tests and git are in [CONTRIBUTING.md](CONTRIBUTING.md).
This section is only about formatting.

Prettier formats the code. Its settings are in `.prettierrc`. A line can be 120 characters long.

One rule is special: **write each property of an object on its own line** when the object has two or more
properties. An object with one property can stay on one line.

```ts
// good
const good = {
  attributes: {
    id: {
      type: 'string',
      required: true,
    },
  },
};

// bad
const bad = { attributes: { id: { type: 'string', required: true } } };
```

`npm run lint` checks this rule. `npx oxlint --fix` fixes it for you. The lint rules are in `.oxlintrc.json`.

## Commands

Run them as `npm run <script>`.

| Script                                                    | What it does                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------ |
| `typecheck`                                               | Checks the types                                             |
| `lint`                                                    | Checks the code with oxlint                                  |
| `test`                                                    | Runs the tests                                               |
| `openapi`                                                 | Writes `contracts/openapi.yaml` from the contracts           |
| `openapi:check`                                           | Fails if `contracts/openapi.yaml` is out of date             |
| `td`                                                      | Writes `design/technical-design.md` from the code            |
| `td:check`                                                | Fails if `design/technical-design.md` is out of date         |
| `local -- src/api/test-takers/get.ts`                     | Runs one handler on your machine                             |
| `diff:dev` / `synth:dev`                                  | Shows what a deploy would change / builds the template       |
| `deploy:dev` / `:sit` / `:uat` / `:prod`                  | Deploys a stage                                              |
| `deploy:dev:hotswap` / `watch:dev`                        | Uploads only the lambda code. For dev only                   |
| `deploy:personal` / `watch:personal` / `destroy:personal` | Your own copy, named `iet-enrolment-ms-<owner>`              |
| `destroy:dev`                                             | Deletes the dev stack                                        |
| `bootstrap`                                               | Prepares the AWS account for deploys. Deploys run it for you |

## First deploy

`@idp-education/iet-cdk` comes from the package registry of its GitLab project. `.npmrc` takes the token from
`NPM_TOKEN`: create a GitLab personal access token with the `read_api` scope and export it in your shell profile.
Without `NPM_TOKEN` no npm command runs in this folder.

1. Run `npm install`.
2. Run `cp .env.example .env`. Then set `AWS_PROFILE` and `OWNER` in `.env`.
3. Deploy the shared stack (`iet-shared-service`) to the same account and stage first. This service needs its SSM
   parameters.
4. Run `npm run diff:dev` and read the result. Then run `npm run deploy:dev`.
   For your own copy, run `npm run deploy:personal`. It uses the `personal` stage. The stack goes to the account of your `AWS_PROFILE`, and its lambdas run outside
   a VPC.
   It fails if `OWNER` is not set.
5. Before the first deploy of a stage: add the Stripe parameters to SSM by hand. See
   [The Stripe parameters](#the-stripe-parameters).

## Check after a deploy

Get a token from the shared consumer user pool first. The README of `iet-shared-service` explains how, in
"Check after a deploy".

```bash
ENV=dev     # the end of the resource names. On the personal stage it is your owner name
STAGE=dev   # the stage in the URL. On the personal stage it is "personal"
API=$(aws apigateway get-rest-apis --query "items[?name=='iet-enrolment-ms-api-gateway-$ENV'].id" --output text)
BASE="https://$API.execute-api.ap-southeast-1.amazonaws.com/$STAGE"

# 1. Health check. No token.
curl $BASE/public/v1/health

# 2. Profile. The first call returns 404, because there is no profile yet.
curl $BASE/test-takers/v1/me -H "Authorization: Bearer $TOKEN"
curl -X POST $BASE/test-takers/v1/me -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"givenName":"Ada","familyName":"Lovelace","dateOfBirth":"1990-01-01","gender":"FEMALE","termsAccepted":true,"termsVersion":"2026-11"}'
curl $BASE/test-takers/v1/me -H "Authorization: Bearer $TOKEN"
curl -X PUT $BASE/test-takers/v1/me -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"gender":"OTHER"}'

# 3. Products. No token. The list is empty until you add rows to the catalogue table.
curl $BASE/public/v1/products

# 4. Enrolment.
curl -X POST $BASE/test-takers/v1/me/enrolments -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"productId":"prod-001"}'
curl $BASE/test-takers/v1/me/enrolments -H "Authorization: Bearer $TOKEN"

# 5. Check-in answers. Take the enrolment id from the list above.
ENROLMENT=<enrolment id>
curl -X PATCH $BASE/test-takers/v1/me/enrolments/$ENROLMENT/check-in-details -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"countryOfResidence":"AUS","firstLanguage":"en","yearsOfEnglishEducation":12,"resultCountry":"AUS"}'

# 6. Payment. The answer has clientSecret and publishableKey for Stripe.js. Every call starts a new checkout.
#    After the payment the enrolment has payment.status COMPLETED and its test window, and is still IN_PROGRESS.
#    Every change of the enrolment is on the bus as EnrolmentChanged: see the log of the test listener (9).
curl -X POST $BASE/test-takers/v1/me/enrolments/$ENROLMENT/payments -H "Authorization: Bearer $TOKEN"

# 7. The Stripe webhook. No token. Without a Stripe signature it answers 400.
curl -X POST $BASE/webhooks/v1/stripe -H 'Content-Type: application/json' -d '{}'

# 8. The development route that sets the status. No token. It does not exist in prod.
curl -X PATCH $BASE/development/v1/enrolments/$ENROLMENT/status -H 'Content-Type: application/json' \
  -d '{"status":"CONFIRMED"}'

# 9. The test listener. Send an event to the integration bus, then read the log group
#    /aws/lambda/iet-enrolment-ms-on-integrationEvent-v1-$ENV. It has a line "INTEGRATION EVENT: ...".
aws events put-events --entries '[{"EventBusName":"iet-integration-bus-'$ENV'","Source":"iet.manual",
  "DetailType":"EnrolmentChanged","Detail":"{\"correlationId\":\"test\"}"}]'

# 10. The answer of SpeakNow, sent by hand. A paid enrolment becomes CONFIRMED and gets its acknowledgement.
#     An enrolment that is not paid stays as it is: see the warning in the log group
#     /aws/lambda/iet-enrolment-ms-on-enrolmentAcknowledged-v1-$ENV.
aws events put-events --entries '[{"EventBusName":"iet-integration-bus-'$ENV'","Source":"iet.manual",
  "DetailType":"EnrolmentAcknowledged","Detail":"{\"metadata\":{\"eventId\":\"test\",
  \"eventType\":\"EnrolmentAcknowledged\",\"source\":\"iet.manual\",\"resourceId\":\"'$ENROLMENT'\",
  \"eventDateTime\":1790553590},\"payload\":{\"externalSystemId\":\"'$ENROLMENT'\",\"id\":\"sn-1\",
  \"testUrl\":\"https://test.example.com/t/1\"}}"}]'
curl $BASE/test-takers/v1/me/enrolments -H "Authorization: Bearer $TOKEN"
```

### The catalogue table

The table is created empty, and there is no tool to fill it yet. Add the rows by hand:

| Row     | `pk`        | `sk`                        | Other fields                                    |
| ------- | ----------- | --------------------------- | ----------------------------------------------- |
| Product | `CATALOGUE` | `PRODUCT#<id>`              | `id`, `name`, `description`, `status`           |
| Price   | `CATALOGUE` | `FEE#<productId>#<country>` | `productId`, `country`, `currency`, `basePrice` |

The TD has two tables for this. Here it is one table, so every read is a simple key query.

## What is not built yet

The target is the
[TD: MVP - Enrolment Microservice](https://idpchange.atlassian.net/wiki/spaces/ID1/pages/5273157664).
This section lists what the TD has and this repository does not have yet.

### Payments: what is left

The payment works, see [Payments](#payments). These parts are not built:

- **The move to the Stripe Payment Service.** The approved SD gives Stripe to a separate service. That service does
  not exist yet, and two things are not described anywhere: its API and the format of `PaymentChangedEvent`.
  When it is ready: delete `src/payments/stripe`, the webhook route and the Stripe parameters. Make the payment
  route call that service. Add a listener of `PaymentChangedEvent` that calls `applyPaymentChange`.
- **The way to SpeakNow and back.** This service sends `EnrolmentChanged` and confirms the enrolment on
  `EnrolmentAcknowledged`, see [Events](#events). The part between them is not in this repository: the shared
  stack forwards to the SpeakNow bus only the `EnrolmentChanged` events with a verified identity, and nothing
  sends `EnrolmentAcknowledged` yet. Its format here is our proposal, SpeakNow has not agreed to it.
- **Refunds.** The ticket MSP-2320 asks to take the test back after a refund. Nothing reads refund events.
- **The webhooks in Stripe do not send `payment_intent.payment_failed` yet.** Add the event to the webhook of every
  stage, see [Adding the webhook in Stripe](#adding-the-webhook-in-stripe). Until then no payment becomes `FAILED`.
- **More to delete with the move to the Stripe Payment Service:** the two queues of Stripe events and the lambda
  behind them.
- **Currencies without cents.** The amount is sent to Stripe as the price times 100. That is right for AUD, USD and
  INR. A currency like JPY needs its own rule before it gets into the catalogue.
- **An alarm on the dead-letter queue** `iet-enrolment-ms-stripe-events-dlq-dev`. Today nobody is told when an
  event gets there.
- **The portal URL** for sit, uat and prod (`testTakerPortalUrl` in the stage config). It is the local frontend
  there now.
- **The webhook in Stripe** for dev and sit. See [Adding the webhook in Stripe](#adding-the-webhook-in-stripe).
  The secret in their configs is empty until then.

### Eligibility check: what is left

The check works, see [Eligibility check](#eligibility-check). Still to do:

- **The key and the contract of IPQS.** The SD says IPQS runs only in the lower environments of IOL, and prod needs a
  contract and an SLA. Someone must put the key into SSM on every stage.
- **The fail mode.** The business has not decided between fail-open and fail-closed (SD, risk R13). The check is
  fail-closed. If the business wants fail-open, that is a change of `refuse` in `src/eligibility/eligibility.ts`.
- **The alarm.** A stage that sells tests and has no parameters in SSM lets everybody pass, and only the log says so
  (an `Eligibility: the check is skipped` error). Nothing watches that line yet.
- **The URL and the fields of IPQS.** The documentation was not reachable when the code was written, so the URL, the
  way to give the key and the names of the fields in `src/eligibility/ipqs.ts` must be checked against it.
- **The payment route.** The check runs when the enrolment is created, as the SD says. A test taker can create an
  enrolment without a VPN and pay with one. Add the check to `POST .../payments` if the business wants it.
- **Retention.** Only the answer is kept in memory, for `cacheSeconds` (5 minutes). The SD asks Privacy to decide if anything more may
  be stored: nothing is.
- **The country of the price.** The check knows the country (`country_code`), but the price is still always `AUS`.

### Purchase rules: what is left

The purchase limit works, see [Enrolments](#enrolments). These parts of the business rules (MSP-2769 to MSP-2789)
are not built:

- **The limit at the end of the payment.** MSP-2772 asks to check the limit again when the payment is confirmed.
  The service checks it when the enrolment is made and when a checkout starts. It does not check it in the
  webhook: the money is taken by then, and what to do with it is not decided (there are no refunds yet).
- **Two purchases at the same moment.** The check reads the enrolments, and nothing in the table keeps a purchase
  over the limit out. Two checkouts of two enrolments that are paid at the same moment can both pass.
- **Enrolments that are never paid.** Every `POST` makes one, and nothing closes or removes it. A second press of
  "Purchase test" makes a second one, unless the client first looks for an unpaid one in the list.
- **One person, many accounts.** The limit counts the purchases of one profile. MSP-2770 asks to count them for
  one identity, over all its accounts. That needs the identity verification.
- **The count for the dashboard.** MSP-2772 asks to show "Tests purchased in the last 30 days: X of 5". No route
  returns that count. The client can count the paid enrolments of `GET /test-takers/v1/me/enrolments` itself.
- **Bundles, bans, the start of a test, refunds** and the other rules of these tickets.

### Identity verification

- Add the table `enrolments-identityVerificationSnapshot` with the key `enrolmentId`. It keeps the result of the
  identity check, one row per enrolment.
- Listen to the `IdentityVerificationChanged` event: a rule on the shared bus, then an SQS queue with a dead-letter
  queue, then a lambda that saves the result. Save a result only if it is newer than the saved one.
  This replaces the test listener.
- Add the result to each enrolment in `GET /test-takers/v1/me/enrolments`.

### Events this service should send

`UserProfileChangedEvent`. The profile table already has a stream, and nobody reads this event yet. When somebody
needs it, add a second `TableChangePipe` in `infra/parts` with the attributes of a profile as its `payload`.

Alarms on the two dead-letter queues of [Events](#events).

### Other events to listen to

`PaymentChangedEvent` from the Stripe Payment Service, when that service exists.

### Account deletion

`DELETE /test-takers/v1/me` only saves the date of the request. Still to do (PRD 2.1, "Delete account request"):

- send a confirmation email;
- pass the request to the IDP admin and track its status;
- delete the personal data here and in Cognito;
- write audit events.

### Other

- Publish `contracts/openapi.yaml` to Confluence from CI (MSP-2368).

## Known differences

These are the places where the code is different from the TD, the PRD or the `docs/api-contracts` branch,
or where something is not decided.

- **Country of the price.** Every enrolment gets the price for `AUS`, like in the TD prototype. The client does
  not send a country. A product with no price for `AUS` gives 400. The service must take the country of the user
  later; where it comes from is not decided (TD risk R10). See `PRICE_COUNTRY` in `src/api/enrolments/post.ts`.
- **Purchase rules.** PRD 2.2, the SD and the TD have no rule for a second purchase. The rule here is the one
  the product owner gave in Teams on 25 November 2026 and MSP-2772 describes: 5 tests in any 30 days. The tickets
  speak of credits and attempts; this service has enrolments, so a paid enrolment is a purchased test. What is
  left is in [Purchase rules: what is left](#purchase-rules-what-is-left).
- **The payment record.** It keeps what the prototype keeps in its `payment` column, with the names of this
  service: `status` for `outcome`, `eventId` for `stripeEventId`, `createdOn` and `receivedOn` for `createdAt` and
  `receivedAt`. The amount is in main units (89), in the prototype it is in cents (8900). The prototype replaces
  the record on every event; here the event is added to it. The status is `COMPLETED`, in the prototype `PAID`. The
  `paymentId` of the prototype is left out: nothing reads it.
- **Stripe.** The SD gives Stripe and its webhook to a separate Stripe Payment Service. Here this service calls
  Stripe and has the webhook, like the TD prototype. See [Payments](#payments).
- **The payment answers 200.** In `docs/api-contracts` it answers 201. Here it can return the open checkout
  again, so it does not always create. The routes that always create, the profile and the enrolment, answer 201.
- **MSP-2320.** The ticket asks to take the test back after a refund. That is not built, see
  [What is left](#payments-what-is-left).
- **Failed payments.** In the SD `FAILED` reads like an end. Here it is not: the same checkout can still be paid.
- **Guardian.** The TD plans a separate route for the consent of a guardian. Here the guardian is part of
  `POST /test-takers/v1/me`, so that route is not needed.
- **Gender.** The PRD lists gender as a sign-up field. Here it is optional.
- **Enrolment fields.** In `docs/api-contracts` the copy of the profile has `userProfileId`. Here this field is
  called `id`, and the enrolment also has `userProfileId` at the top level.
- **Status route.** In `docs/api-contracts` it is under `/test-takers`. Here it is under `/development`, with no
  token, and only outside prod. The build fails if a `development` route gets into prod.
- **First language.** `firstLanguage` accepts any 2 or 3 small letters. Which ISO 639 list to use is not agreed.
- **Soft response check.** A record that was saved before a new required field was added is returned without
  that field. The response then does not match the API description. Look for the warning in the log.
- **Names.** The TD prototype uses `envoy-*` names. This repository uses `iet-*` names. Keep it that way.
- **A confirmed enrolment and the identity check.** The model says that a `CONFIRMED` enrolment is paid and
  verified. The listener of `EnrolmentAcknowledged` checks only the payment: SpeakNow gets an enrolment only after
  the identity is verified, so it can not acknowledge an unverified one. In the SD a paid enrolment goes to SpeakNow
  without waiting for the check.
- **Country codes.** The eligibility check and its list of countries use ISO 3166-1 alpha-2 (`AU`), as IPQS gives them. The
  prices and the check-in answers use alpha-3 (`AUS`). Nothing connects the two lists yet.
- **The error of a refused address.** The SD says to add the codes to the `Conflict` error, so they are 409. A 503 is used
  only when the check could not run.
