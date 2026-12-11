# Accord operations

## Managed runtime

Neander resolves the service requirements declared in `.neander/compose.yaml`.
Accord keeps company membership, signing permissions, private document bytes and
the durable outbox in the migrated PostgreSQL database. Native Firebase verifies
staff identity in the project's tenant. SES sends application mail using the
project sender and configuration set. EventBridge runs the declared job callback
every minute. The callback reaches Accord’s authenticated job endpoint using a
generated credential assigned to the scheduler's project.

The first company claim uses the original publisher's verified email from
Neander. Open the email sign-in link, provide the company name and set the
admin password. Existing staff establish their managed identity with their
current work email. After verification Accord connects it to the existing
company role and record ID. Existing demo records remain available for
isolated tests. Seeded names and emails confer no authority.

## Delivery and recovery

A provider acknowledgment does not prove receipt by an inbox. A definite rejection,
a transient throttle and an uncertain provider outcome appear separately. Retry
is available for definite failures under the existing eligibility rules. Uncertain
delivery needs reconciliation before reissue. Authentication recovery uses the
managed identity provider. Old Accord recovery URLs lead to the current sign-in
recovery action.

The workspace's webhook settings control an optional outbound destination.
Signing and completion files remain private. Exported recovery data contains
confidential evidence and must be handled by the operator according to their
retention policy.
