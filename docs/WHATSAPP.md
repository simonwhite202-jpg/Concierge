# WhatsApp as the host channel

**Decision: use the WhatsApp Business Cloud API for host notifications and replies, and keep a small owner web view (no app install) for the things a chat is bad at: editing the guide, ideas, stays and tablets.**

## Why it works

| Need | How the Cloud API handles it |
| --- | --- |
| Tell the host about a new guest question, even days after they last messaged | A pre-approved **utility template** (`guest_question`). Templates are the only thing a business may send outside the 24-hour window. |
| Host answers from WhatsApp | The host **swipe-replies** to the notification. The webhook includes `context.id` (the notification's message id), which we stored against the question, so the answer is routed to the right guest session. A `#CODE` at the start of a message, or there being exactly one open question, also works. |
| "Reply to this guest" vs "Reply and save to house guide" | After the host's text arrives we send **interactive reply buttons**: *Reply to guest only*, *Reply & add to guide*, *Cancel*. The host has just messaged, so the 24-hour window is open and interactive messages are allowed. |
| Remove personal details before publishing | *Reply & add to guide* sends the reply to the guest as written, then creates a **draft** guide entry rewritten without names, dates or one-off permissions and shows it with *Publish to guide* / *Keep as draft* buttons, plus a link to edit it in the browser first. |
| Retries and double taps | Every inbound message id is processed once; each draft can only move from `pending` once; replies carry an idempotency key. |
| Only the host can answer | Inbound messages are accepted only from numbers saved on an owner account, and webhook bodies must carry a valid `X-Hub-Signature-256`. |

Things to know:

- The business number must be **a separate number** registered to the WhatsApp Business Platform. The host keeps using their normal WhatsApp on their phone and messages arrive from "Coillemore Concierge" (or similar). A number already used in the WhatsApp or WhatsApp Business app has to be migrated off it first.
- Template messages to the host are charged per message by Meta (utility category; small amounts per message in the UK). Messages inside an open 24-hour window, including the buttons, are not charged under the current per-message pricing.
- Template parameters cannot contain line breaks; the app flattens guest questions automatically.
- Interactive button titles are limited to 20 characters; ours fit.

If WhatsApp ever isn't available, nothing breaks: every question is saved first and always appears in the owner **Inbox** at `/owner`, where the same two reply choices exist.

## Setup (about an hour, once)

1. **Meta Business account**: business.facebook.com. Verification may be requested before you can message at volume; a single host is well within the unverified limits.
2. **Create an app** at developers.facebook.com → *Business* type → add the **WhatsApp** product.
3. **Add a phone number** under WhatsApp → API Setup, verify it by SMS or call, and note the **Phone number ID**.
4. **Permanent token**: Business settings → System users → add an admin system user → *Generate token* for the app with `whatsapp_business_messaging` and `whatsapp_business_management`. Put it in `WHATSAPP_TOKEN`.
5. **App secret**: App settings → Basic → App secret → `WHATSAPP_APP_SECRET`.
6. **Template**: WhatsApp Manager → Message templates → create, category **Utility**, name `guest_question`, language **English (UK)** (`en_GB`), body:

   ```
   New guest question at {{1}} ({{2}}): "{{3}}". Reply to this message to answer.
   ```

   Sample values: `Coillemore House`, `#K7QM`, `Where should we put wet boots?`. Approval is usually quick.
7. **Webhook**: WhatsApp → Configuration → Callback URL `https://YOUR-HOST/api/whatsapp/webhook`, Verify token = your `WHATSAPP_VERIFY_TOKEN`. Subscribe to the **messages** field. This needs the app deployed on public HTTPS.
8. In the owner view → *House & stays* → *WhatsApp*, save your own WhatsApp number in international format (e.g. `447700900123`) and tap **Send a test**. Reply to the test message and you should get the answer buttons (there is no real question behind it, so it will say there are no open questions).

## Fallback

If the Meta setup is not wanted, leave the `WHATSAPP_*` variables unset. The owner web view at `/owner` can be added to the host's home screen and works as the owner app: Inbox opens first when questions are waiting and the tab title shows the count.
