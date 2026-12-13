// Twilio request signature validation (X-Twilio-Signature):
// HMAC-SHA1 of the full URL plus POST params sorted by name, base64 encoded.
import crypto from "node:crypto";

export function computeSignature(authToken, url, params = {}) {
  const data = Object.keys(params).sort().reduce((acc, k) => acc + k + params[k], url);
  return crypto.createHmac("sha1", authToken).update(Buffer.from(data, "utf8")).digest("base64");
}

export function validateSignature(authToken, signature, url, params = {}) {
  if (!authToken || !signature) return false;
  const expected = Buffer.from(computeSignature(authToken, url, params));
  const got = Buffer.from(String(signature));
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}
