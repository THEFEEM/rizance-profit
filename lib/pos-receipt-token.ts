import { createHash } from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";
import { z } from "zod";

const audience = "rizance-pos-receipt";
const lifetimeSeconds = 7 * 24 * 60 * 60;
const scopeSchema = z.object({ userId: z.string().uuid(), billId: z.string().uuid() });

function key() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 16) throw new Error("Missing receipt token key material");
  return createHash("sha256").update(secret).update("\0").update(audience).digest();
}

export async function createReceiptToken(scope: z.infer<typeof scopeSchema>) {
  const expiresAt = Math.floor(Date.now() / 1000) + lifetimeSeconds;
  const token = await new EncryptJWT(scope)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setAudience(audience)
    .setExpirationTime(expiresAt)
    .encrypt(key());
  return { token, expiresAt: new Date(expiresAt * 1000).toISOString() };
}

export async function readReceiptToken(token: unknown) {
  if (typeof token !== "string" || token.length > 512) return null;
  const receiptKey = key();
  try {
    const { payload } = await jwtDecrypt(token, receiptKey, {
      audience,
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
      requiredClaims: ["exp"],
    });
    const scope = scopeSchema.safeParse(payload);
    return scope.success ? scope.data : null;
  } catch {
    return null;
  }
}
