"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  announceSession,
  authRequest,
  bootstrap,
  challengeProof,
  submitOneTime,
  type CodeSet,
  type LoginResult,
} from "./api";
import {
  AuthPage,
  EmailInput,
  Feedback,
  PasswordInput,
  RecoveryCodes,
  TotpInput,
  field,
  submit,
  useAction,
  useDiscardSecrets,
} from "./ui";

const loginRoutes = {
  VERIFY_TOTP: "/login/totp",
  ENROL_TOTP: "/login/enrolment",
};

export function SignIn() {
  const router = useRouter();
  const action = useAction();
  return (
    <AuthPage title="Staff sign in">
      <form
        className="stack"
        method="post"
        onSubmit={(event) =>
          submit(event, action, async (fields, form) => {
            const { csrfToken } = await bootstrap();
            const password = field(fields, "password");
            form.reset();
            const result = await authRequest<LoginResult>("/auth/login", {
              method: "POST",
              csrf: csrfToken,
              body: { email: field(fields, "email"), password },
            });
            if ("next" in result) router.replace(loginRoutes[result.next]);
            else {
              announceSession("changed");
              router.replace("/dashboard");
            }
          })
        }
      >
        <EmailInput />
        <PasswordInput />
        <button disabled={action.disabled}>Sign in</button>
      </form>
      <Feedback action={action} />
      <div className="row">
        <Link href="/forgot-password">Forgot password?</Link>
        <Link href="/verify-email">Verify email</Link>
      </div>
    </AuthPage>
  );
}

export function FactorProof({ recovery = false }: { recovery?: boolean }) {
  const router = useRouter();
  const action = useAction();
  const [restart, setRestart] = useState(false);
  return (
    <AuthPage
      title={recovery ? "Use a recovery code" : "Authenticator verification"}
    >
      <p className="muted">
        {recovery
          ? "Using a saved code starts authenticator replacement."
          : "Enter the six-digit code from your authenticator."}
      </p>
      <form
        className="stack"
        method="post"
        onSubmit={(event) =>
          submit(event, action, async (fields, form) => {
            const { csrfToken } = await challengeProof();
            form.reset();
            if (recovery) {
              await submitOneTime(
                () =>
                  authRequest<{ next: "REPLACE_TOTP" }>("/auth/2fa/recovery", {
                    method: "POST",
                    csrf: csrfToken,
                    body: {
                      recoveryCode: field(fields, "recoveryCode").trim(),
                    },
                  }),
                () => setRestart(true),
              );
              router.replace("/login/authenticator-replacement");
            } else {
              await authRequest<LoginResult>("/auth/2fa/verify", {
                method: "POST",
                csrf: csrfToken,
                body: { code: field(fields, "code") },
              });
              announceSession("changed");
              router.replace("/dashboard");
            }
          })
        }
      >
        {recovery ? (
          <label>
            Recovery code
            <input
              name="recoveryCode"
              autoComplete="off"
              spellCheck={false}
              required
              maxLength={128}
            />
          </label>
        ) : (
          <TotpInput />
        )}
        <button disabled={action.disabled || restart}>
          {recovery ? "Start replacement" : "Verify code"}
        </button>
      </form>
      {restart && (
        <p className="notice">
          Check the replacement step before using another code.{" "}
          <Link href="/login/authenticator-replacement">
            Continue replacement
          </Link>
        </p>
      )}
      <Feedback action={action} />
      <div className="row">
        <Link href={recovery ? "/login/totp" : "/login/recovery-code"}>
          {recovery ? "Use an authenticator code" : "Use a recovery code"}
        </Link>
        <Link href="/login">Start sign-in again</Link>
      </div>
    </AuthPage>
  );
}

type Setup = { manualKey: string; otpauthUri: string; expiresAt: string };

export function Enrolment({ replacement = false }: { replacement?: boolean }) {
  const [setup, setSetup] = useState<Setup>();
  const [codes, setCodes] = useState<string[]>();
  const [expired, setExpired] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const generation = useRef(0);
  const discard = useCallback(() => {
    generation.current++;
    setSetup(undefined);
    setCodes(undefined);
  }, []);
  useDiscardSecrets(discard);
  const router = useRouter();
  const action = useAction();
  useEffect(() => {
    if (!setup) return;
    const timer = window.setTimeout(
      () => {
        setExpired(true);
        discard();
      },
      Math.max(0, Date.parse(setup.expiresAt) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [setup, discard]);
  return (
    <AuthPage
      title={replacement ? "Replace authenticator" : "Set up authenticator"}
    >
      {codes ? (
        <RecoveryCodes
          codes={codes}
          finish={() => {
            discard();
            router.replace("/dashboard");
          }}
        />
      ) : (
        <>
          <p className="muted">
            {replacement
              ? "Your old authenticator stays active until you verify the replacement."
              : "Add this salon account to your authenticator and verify a fresh code."}
          </p>
          {expired && (
            <p role="alert" className="notice error">
              This setup has expired. Start sign-in again.
            </p>
          )}
          {!setup && !expired && !uncertain && (
            <button
              disabled={action.disabled}
              onClick={() =>
                void action.run(async () => {
                  const started = generation.current;
                  const { csrfToken } = await challengeProof();
                  const next = await authRequest<Setup>("/auth/2fa/enrolment", {
                    method: "POST",
                    csrf: csrfToken,
                  });
                  if (started === generation.current) setSetup(next);
                })
              }
            >
              Show setup key
            </button>
          )}
          {setup && (
            <div className="stack">
              <div>
                <h2>Manual setup key</h2>
                <code className="secret">{setup.manualKey}</code>
              </div>
              <a
                href={
                  setup.otpauthUri.startsWith("otpauth://totp/")
                    ? setup.otpauthUri
                    : undefined
                }
              >
                Open in authenticator
              </a>
              <form
                className="stack"
                onSubmit={(event) =>
                  submit(event, action, async (fields, form) => {
                    const started = generation.current;
                    const { csrfToken } = await challengeProof();
                    form.reset();
                    const result = await submitOneTime(
                      () =>
                        authRequest<CodeSet>("/auth/2fa/enrolment/confirm", {
                          method: "POST",
                          csrf: csrfToken,
                          body: { code: field(fields, "code") },
                        }),
                      () => {
                        discard();
                        setUncertain(true);
                      },
                    );
                    if (started !== generation.current) return;
                    setSetup(undefined);
                    setCodes(result.recoveryCodes);
                    announceSession("changed");
                  })
                }
              >
                <TotpInput />
                <button disabled={action.disabled}>
                  Confirm authenticator
                </button>
              </form>
            </div>
          )}
          <Feedback action={action} />
          {(replacement || uncertain) && (
            <p className="muted">
              If confirmation may have succeeded, sign in with the new
              authenticator and regenerate your recovery codes in Security.
            </p>
          )}
          <Link href="/login">Back to sign-in</Link>
        </>
      )}
    </AuthPage>
  );
}
