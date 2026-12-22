# Oceanside Country Club — Pro Lesson Booking Email Templates

Mobile-first, email-client-safe HTML transactional email templates for the Oceanside Country Club Staff Scheduling & Pro Lesson Booking PWA. Styled to mirror `/workspace/junior-tracker/design-system/tokens.css`.

## File Manifest

| File | Recipient | Trigger |
| --- | --- | --- |
| `booking-confirmation-member.html` | Member | Immediately after online booking |
| `booking-confirmation-pro.html` | Teaching Pro | Immediately after online booking |
| `lesson-reminder-pro.html` | Teaching Pro | 24 hours & 2 hours before lesson start |
| `lesson-reminder-member.html` | Member (optional) | 24 hours & 2 hours before lesson start |
| `reschedule-confirmation.html` | Member & Pro | Immediately after either side reschedules |
| `cancellation-confirmation.html` | Member & Pro | Immediately after either side cancels |

## Visual System & Email Engineering

- **Palette:** Warm limestone canvas (`#FAF8F4`), pure white card (`#FFFFFF`), linen inset box (`#F2EFE9`), warm hairline border (`#E6E1D8`), Club Pine (`#0F3D2E`), Heritage Navy (`#142130`), Slate (`#475569`), Champagne Gold (`#B8924A`), Terracotta (`#C86D44` / `#B8532A`).
- **Typography:** `Georgia, 'Times New Roman', serif` for editorial club headings; system sans-serif stack for body copy and tabular numbers.
- **Email-client compatibility:** Table-based `max-width: 600px` layout, 100% inline CSS, VML bulletproof buttons for Outlook (`min-height: 48px`), hidden inbox preheader text, zero external images or web-font dependencies (pure HTML/CSS `OCC` monogram badge).

## Sender & Subject Line Recommendations (Resend / Postmark)

- **From:** `Oceanside Country Club Tennis <tennis@oceansidecountryclub.com>` (or your verified Resend/Postmark subdomain, e.g. `bookings@mail.oceansidecountryclub.com`)
- **Reply-To:** Teaching pro's club email (or `proshop@oceansidecountryclub.com`) so replies never bottleneck on Dorian.

| Template | Suggested Subject Line |
| --- | --- |
| `booking-confirmation-member.html` | `Confirmed: Tennis Lesson with {{pro_name}} — {{lesson_date}} at {{lesson_time}}` |
| `booking-confirmation-pro.html` | `New Lesson: {{member_name}} — {{lesson_date}} at {{lesson_time}} ({{court}})` |
| `lesson-reminder-pro.html` | `Reminder ({{reminder_window}}): {{member_name}} at {{lesson_time}} · {{court}}` |
| `lesson-reminder-member.html` | `Reminder ({{reminder_window}}): Tennis Lesson with {{pro_name}} at {{lesson_time}}` |
| `reschedule-confirmation.html` | `Rescheduled: Tennis Lesson now {{new_date_time}} ({{court}})` |
| `cancellation-confirmation.html` | `Cancelled: Tennis Lesson on {{lesson_date}} at {{lesson_time}}` |

## Variable Schema (Mustache / Handlebars)

| Variable | Example | Used In |
| --- | --- | --- |
| `{{member_name}}` | `Sarah Mitchell` | All templates |
| `{{member_contact}}` | `(386) 555-0194` or email | `booking-confirmation-pro`, `lesson-reminder-pro` |
| `{{pro_name}}` | `Coach Marco Rivera` | All templates |
| `{{recipient_name}}` | `Sarah Mitchell` or `Coach Marco Rivera` | `reschedule-confirmation`, `cancellation-confirmation` |
| `{{lesson_type}}` | `Private Lesson (1-on-1)` | All templates |
| `{{lesson_date}}` | `Friday, Dec 18, 2026` | All except `reschedule-confirmation` |
| `{{lesson_time}}` | `9:00 AM EST` | All except `reschedule-confirmation` |
| `{{duration}}` | `60 min` | All templates |
| `{{court}}` | `Har-Tru Court 3` | All templates |
| `{{notes}}` | `Serve & return focus` (pass `"None"` if blank) | Confirmation & reminder templates |
| `{{booking_id}}` | `OCC-4829` | All templates |
| `{{reschedule_url}}` | Signed one-tap token URL | Confirmation, reminder, reschedule templates |
| `{{cancel_url}}` | Signed one-tap token URL | Confirmation, reminder, reschedule templates |
| `{{add_to_calendar_url}}` | `.ics` download or Google Calendar link | Member confirmation/reminder, pro confirmation, reschedule |
| `{{schedule_url}}` | Deep link to pro's weekly schedule in PWA | `booking-confirmation-pro`, `lesson-reminder-pro` |
| `{{book_lesson_url}}` | Member online booking page URL | `cancellation-confirmation` |
| `{{old_date_time}}` | `Fri, Dec 18 · 9:00 AM EST` | `reschedule-confirmation` |
| `{{new_date_time}}` | `Sat, Dec 19 · 10:30 AM EST` | `reschedule-confirmation` |
| `{{reminder_window}}` | `Tomorrow` or `In 2 Hours` | `lesson-reminder-pro`, `lesson-reminder-member` |
| `{{changed_by}}` | `Sarah Mitchell` or `Coach Marco Rivera` | `reschedule-confirmation`, `cancellation-confirmation` |

## Plain-Text Fallback & Integration Tips

1. **Always pass a `text` field** alongside `html` in Resend/Postmark for spam-score hygiene and smartwatch/notification previews (keep the key facts + raw `reschedule_url` and `cancel_url` at the top).
2. **Escape user-supplied strings** (`member_name`, `notes`, `changed_by`) before template interpolation to prevent HTML injection.
3. **Signed one-tap action tokens:** Make `reschedule_url` and `cancel_url` single-purpose, signed JWT/HMAC links scoped to `booking_id` so members and pros can reschedule or cancel in one tap without a login wall (and show a quick confirmation step on the landing page so email link-scanners/prefetchers never auto-cancel a lesson).
4. **Empty notes handling:** If a member leaves notes blank, pass `"None"` or strip the Notes `<tr>` row on the server before sending.
