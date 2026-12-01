export {
  MAX_TIMESTAMP_AGE_SECONDS,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  signWebhookPayload,
  verifyWebhookSignature,
  type VerifySignatureOptions,
  type VerifySignatureResult,
} from "./signature.js";

export {
  MAX_WEBHOOK_BODY_BYTES,
  readRawBodyWithLimit,
  type ReadBodyResult,
} from "./body-limit.js";

export {
  extractInboxAliases,
  parseRecipientAddresses,
} from "./recipient.js";

export {
  InboundEmailSchema,
  MAX_STORED_TEXT_CHARS,
  classifyEmailCategory,
  extractOtpCode,
  extractPlainText,
  stripHtmlAndScripts,
  type InboundEmailPayload,
} from "./parse.js";

export {
  processInboundEmail,
  type InboundProcessResult,
  type ProcessInboundDeps,
} from "./processor.js";

export {
  handleInboundWebhookRequest,
  type HandleWebhookDeps,
  type WebhookHttpResponse,
} from "./webhook.js";
