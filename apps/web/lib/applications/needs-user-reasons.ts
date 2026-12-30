/**
 * Classifies and formats needs_user_reason values that require manual completion
 * (CAPTCHA/bot checks or unsupported/invalid application URLs).
 */
export function isCaptchaReason(reason?: string | null): boolean {
  if (!reason) return false;
  return reason === "captcha" || reason.toLowerCase().includes("captcha");
}

export function isUnsupportedUrlReason(reason?: string | null): boolean {
  if (!reason) return false;
  return (
    reason.startsWith("Unsupported ATS URL") ||
    reason.startsWith("Invalid job application URL")
  );
}

export function isManualActionReason(reason?: string | null): boolean {
  return isCaptchaReason(reason) || isUnsupportedUrlReason(reason);
}

export function getManualActionDescription(reason?: string | null): string {
  if (isCaptchaReason(reason)) {
    return "A CAPTCHA or bot check was detected on the employer's page. Per Qlam safety policies, we never solve or bypass bot checks. You can quickly finish applying manually:";
  }
  if (reason && reason.trim().length > 0) {
    return `${reason.trim()} You can finish applying manually using your tailored resume and profile fields below:`;
  }
  return "This job uses an unsupported application URL outside standard Greenhouse, Lever, or Ashby boards. You can finish applying manually using your tailored resume and profile fields below:";
}
