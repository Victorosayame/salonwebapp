export type Role = "OWNER" | "MANAGER" | "STAFF" | "RECEPTIONIST" | "CUSTOMER";
export type User = {
  id: string;
  displayName: string;
  email: string;
  emailVerifiedAt: string;
};
export type Membership = {
  id: string;
  businessId: string;
  businessName: string;
  businessSlug: string;
  roles: Role[];
  status: string;
};
export type Session = {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
};
export type Account = {
  user: User;
  currentMembership: Membership;
  session: Session;
  activeMemberships: Membership[];
};
export type Proof = { csrfToken: string; expiresAt: string };
export type LoginResult =
  | {
      user: User;
      currentMembership: Membership;
      session: Session;
      csrfToken: string;
    }
  | {
      next: "VERIFY_TOTP" | "ENROL_TOTP";
      csrfToken: string;
      challengeExpiresAt: string;
    };
export type CodeSet = { recoveryCodes: string[]; remainingCodeCount: number };

export class AuthError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly retryAfter?: number,
  ) {
    super("Authentication request failed");
  }
}

const messages: Record<string, string> = {
  INVALID_CREDENTIALS: "Email or password is incorrect.",
  ACCOUNT_INACTIVE:
    "This account is inactive. Contact your salon administrator.",
  EMAIL_VERIFICATION_REQUIRED: "Verify your email before signing in.",
  MEMBERSHIP_INACTIVE: "This account cannot sign in to this salon.",
  STAFF_PROFILE_REQUIRED:
    "Your salon must link an active staff profile before you can sign in.",
  AUTHENTICATION_REQUIRED:
    "This sign-in or session has expired. Sign in again.",
  INVALID_SECOND_FACTOR: "That authenticator code could not be verified.",
  TOTP_REPLAYED: "That code was already used. Wait for the next code.",
  INVALID_RECOVERY_CODE: "That recovery code could not be verified.",
  TOTP_ENROLMENT_IN_PROGRESS:
    "Finish the current authenticator setup or wait for it to expire.",
  REAUTHENTICATION_REQUIRED: "Verify your identity before trying this action.",
  REAUTHENTICATION_FAILED: "Your credentials could not be verified.",
  CSRF_INVALID:
    "Your security proof changed. Review the form before submitting it again.",
  INVALID_OR_EXPIRED_TOKEN:
    "This link is invalid, expired, or already used. Request a new link.",
  PASSWORD_POLICY_FAILED:
    "Choose a different password with 12 to 128 Unicode characters and no control characters.",
  INVALID_AUTH_INPUT: "Check the information entered and try again.",
  FORBIDDEN: "You do not have permission to do this.",
  SESSION_NOT_FOUND: "This session is no longer available in this business.",
};

export function explain(error: unknown) {
  if (!(error instanceof AuthError))
    return "The request could not be completed. Check your connection and try again.";
  if (error.status === 429)
    return "Too many attempts. Try again after the displayed wait.";
  if (error.status === 503)
    return "Authentication is temporarily unavailable. Check your current state before trying again.";
  if (error.code === "AUTH_CONFIGURATION")
    return "Account access is unavailable because the API is not configured.";
  return (
    messages[error.code] ??
    (error.status === 403
      ? messages.FORBIDDEN
      : "The request could not be completed. Check the information and try again.")
  );
}

function apiOrigin() {
  const configured =
    process.env.NEXT_PUBLIC_AUTH_API_ORIGIN ??
    (process.env.NODE_ENV === "development" ? "http://localhost:4000" : "");
  try {
    const url = new URL(configured);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      url.origin === configured &&
      (url.protocol === "https:" || (url.protocol === "http:" && loopback))
    )
      return url.origin;
  } catch {
    // An invalid value is handled below without disclosing configuration.
  }
  throw new AuthError(0, "AUTH_CONFIGURATION");
}

export async function authRequest<T>(
  path: `/${string}`,
  options: {
    method?: "POST" | "DELETE";
    body?: object;
    csrf?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const response = await fetch(apiOrigin() + "/api/v1" + path, {
    method: options.method ?? "GET",
    credentials: "include",
    cache: "no-store",
    redirect: "error",
    signal: options.signal,
    headers: options.method
      ? {
          "Content-Type": "application/json",
          ...(options.csrf ? { "X-CSRF-Token": options.csrf } : {}),
        }
      : undefined,
    body: options.method ? JSON.stringify(options.body ?? {}) : undefined,
  });
  if (response.status === 204) return undefined as T;
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const code =
      body &&
      typeof body === "object" &&
      "code" in body &&
      typeof body.code === "string"
        ? body.code
        : "";
    const delay = response.headers.get("Retry-After");
    const seconds = delay && /^\d+$/.test(delay) ? Number(delay) : undefined;
    throw new AuthError(
      response.status,
      code,
      seconds && Number.isSafeInteger(seconds) ? seconds : undefined,
    );
  }
  if (body === undefined) throw new AuthError(503, "INVALID_RESPONSE");
  return body as T;
}

export const bootstrap = () =>
  authRequest<Proof>("/auth/csrf", { method: "POST" });
export const challengeProof = () =>
  authRequest<Proof>("/auth/csrf?kind=challenge");
export const sessionProof = () => authRequest<Proof>("/auth/csrf");

export async function submitOneTime<T>(
  submit: () => Promise<T>,
  discard: () => void,
) {
  try {
    return await submit();
  } catch (error) {
    if (!(error instanceof AuthError) || error.status >= 500) discard();
    throw error;
  }
}

export function announceSession(message: "ended" | "changed") {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel("salon-account");
  channel.postMessage(message);
  channel.close();
}
