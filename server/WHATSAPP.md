# A1 Groups booking confirmations

Use a WhatsApp Business Platform sender connected to Meta’s Cloud API. In WhatsApp Manager, submit a utility template named **a1_booking_confirmation** in English with positional body parameters, no header and no buttons.

    Hello {{1}},
    Your booking is confirmed.

    Venue: {{2}}
    Event: {{3}}
    Date: {{4}} · {{5}}
    Guests: {{6}}

    Total: {{7}}
    Received: {{8}}
    Balance: {{9}}

    Please reply if any details need correcting.
    Thank you,
    A1 Groups

Example values in order are Ravi, A1 Grand, Wedding, 25 Dec 2026, Morning, 300, ₹50,000, ₹10,000 and ₹40,000.

After approval, set the five WhatsApp variables in the backend host's environment settings. Use the phone number ID from Meta, the approved template's exact name and language code, a supported Graph API version including its leading v, and a server access token with WhatsApp messaging permission. Keep credentials out of chat, Git and Expo. See [Meta’s setup guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview).

Deploy the server and updated app. First test with a consenting test recipient. Open the WhatsApp preview on a confirmed or paid booking, verify the recipient and details, confirm consent and tap **Send directly via WhatsApp**.

The server records one submission per booking revision. Acceptance is not proof of delivery. If confirmation is missing, check Meta's messaging records before sending manually. A new booking edit creates a new revision.
