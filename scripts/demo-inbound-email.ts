import crypto from "node:crypto";
import process from "node:process";

const alias = process.argv[2]?.trim();
const code = process.argv[3]?.trim() || "482913";

if (!alias) {
  console.error("Usage: node --experimental-strip-types scripts/demo-inbound-email.ts <inbox_alias> [otp_code]");
  process.exit(1);
}

const secret = process.env.INBOUND_WEBHOOK_SECRET;
if (!secret) {
  console.error("Missing INBOUND_WEBHOOK_SECRET environment variable.");
  process.exit(1);
}

const inboxDomain = process.env.QLAM_INBOX_DOMAIN || "mail.qlam.app";
const webhookUrl = process.env.WEBHOOK_URL || "http://localhost:3000/api/inbox/webhook";

const payload = {
  message_id: `demo-${Date.now()}-${crypto.randomUUID()}`,
  from: "no-reply@us.greenhouse-mail.io",
  to: `${alias}@${inboxDomain}`,
  subject: "Your application security code",
  text: `Enter this security code to finish submitting your application: ${code}.`,
};

const rawBody = JSON.stringify(payload);
const timestamp = Math.floor(Date.now() / 1000);
const signedBytes = Buffer.concat([
  Buffer.from(`${timestamp}.`, "utf8"),
  Buffer.from(rawBody, "utf8"),
]);
const signature = crypto
  .createHmac("sha256", secret)
  .update(signedBytes)
  .digest("hex");

const response = await fetch(webhookUrl, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-qlam-timestamp": String(timestamp),
    "x-qlam-signature": signature,
  },
  body: rawBody,
});

const responseBody = await response.text();
console.log(`Webhook response (${response.status}): ${responseBody}`);
