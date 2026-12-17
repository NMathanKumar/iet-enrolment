<!-- Written by the Kiro agent, by design/kiro-instruction.md. Review it in the merge request like code. -->

# iet-enrolment-ms

## Overview

The Enrolment microservice is the backend of the Test Taker Portal of IDP English Test. It does two jobs:

- it keeps the profile of a test taker;
- it keeps the enrolments of a test taker. An enrolment means "this person signed up for this test".

It also starts the payment of an enrolment in Stripe and saves the result. The tables, the routes, the events and
the AWS resources are in the sections below: they are built from the code by a script.

## How a test is bought

1. The test taker signs in and creates a profile. The service takes the user from the access token only.
2. The portal reads the products with their prices and creates an enrolment for a product. The enrolment keeps its
   own copy of the profile, the product and the price. A test taker can buy at most 5 tests in any 30 days.
3. The portal starts the payment. The service creates a Stripe checkout for the price saved in the enrolment, and
   the test taker pays in the embedded checkout of Stripe. Card data never reaches this service.
4. Stripe calls the webhook of the service. The webhook puts the event into a queue, and a lambda behind the queue
   saves the result of the payment in the enrolment.
5. Every change of an enrolment goes to the integration bus as `EnrolmentChanged`. A pipe reads the stream of the
   enrolment table and sends the event, so a saved change always has its event.
6. SpeakNow gets the paid enrolment and answers with `EnrolmentAcknowledged` and the link of the test. The
   enrolment becomes `CONFIRMED` and gets its test window of 21 days. This change is sent as `EnrolmentChanged`
   again.

## Connections to other services

| Service              | What connects them                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------- |
| Test Taker Portal    | Calls the REST API with the token of the signed-in user. Shows the embedded Stripe checkout |
| `iet-shared-service` | Owns the consumer user pool and the integration bus. This service reads their ids from SSM  |
| Stripe               | The service creates checkout sessions and gets the results on its webhook. Technical debt   |
| SpeakNow             | Gets `EnrolmentChanged` through the shared stack and answers with `EnrolmentAcknowledged`   |
