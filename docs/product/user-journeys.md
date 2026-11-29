# User Journeys

## Guest booking
1. Visit salon website.
2. Choose a service.
3. Choose a professional or any available professional.
4. Choose date and available time.
5. Enter name and phone; email optional.
6. Review appointment, price and deposit policy.
7. Submit booking.
8. Receive reference and current status.

## Optional customer account
1. Register/sign in using the customer identity flow.
2. Verify contact details before sensitive account actions.
3. Book while authenticated.
4. View own eligible upcoming and past appointments.
5. Request cancellation/rescheduling within policy.

Guest booking must not be blocked by account registration.

## Manual confirmation
- Booking begins as `PENDING`.
- Owner/manager reviews it.
- Owner confirms or cancels.
- Customer-facing status updates.
- Pending booking reserves its slot until resolved or explicitly expired by policy.

## Automatic confirmation
- API validates staff, service, schedules, availability and deposit conditions.
- Eligible booking becomes `CONFIRMED`.
- If a required deposit is configured, confirmation must wait for the required deposit condition.

## Deposit
- `NONE`: no deposit.
- `OPTIONAL`: customer may proceed without payment if business allows.
- `REQUIRED`: deposit condition must be met before confirmation.
- MVP can record cash/bank transfer deposits manually.
- Do not represent an initiated or unverified payment as paid.

## Walk-in
Owner/manager selects customer, service, staff and time. The same backend availability and conflict rules apply as online booking.

## Staff
Staff can view assigned appointments and update only permitted states. Owner/manager retain broader administrative access.
