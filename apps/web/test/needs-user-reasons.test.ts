import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  getManualActionDescription,
  isCaptchaReason,
  isManualActionReason,
  isUnsupportedUrlReason,
} from "../lib/applications/needs-user-reasons";

describe("needs_user reason classification for manual-action card", () => {
  test("routes unsupported and invalid ATS URLs to manual-action card", () => {
    const stripeReason =
      'Unsupported ATS URL or unknown job board domain "stripe.com". Qlam only supports official Greenhouse, Lever, and Ashby job boards.';
    const invalidReason = "Invalid job application URL: Invalid URL";

    assert.equal(isUnsupportedUrlReason(stripeReason), true);
    assert.equal(isManualActionReason(stripeReason), true);
    assert.equal(isCaptchaReason(stripeReason), false);
    assert.ok(getManualActionDescription(stripeReason).includes("stripe.com"));
    assert.ok(getManualActionDescription(stripeReason).includes("finish applying manually"));

    assert.equal(isUnsupportedUrlReason(invalidReason), true);
    assert.equal(isManualActionReason(invalidReason), true);
  });

  test("keeps captcha, review, verification_code, and custom questions distinct", () => {
    assert.equal(isManualActionReason("captcha"), true);
    assert.ok(getManualActionDescription("captcha").includes("CAPTCHA or bot check"));

    assert.equal(isManualActionReason("review"), false);
    assert.equal(isManualActionReason("verification_code"), false);
    assert.equal(isManualActionReason('Missing required questions: [{"key":"q1"}]'), false);
    assert.equal(isManualActionReason(null), false);
  });
});
