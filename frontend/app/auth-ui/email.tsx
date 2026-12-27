"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { announceSession, authRequest, bootstrap, submitOneTime } from "./api";
import {
  AuthPage,
  EmailInput,
  Feedback,
  NewPasswordInputs,
  field,
  readNewPassword,
  submit,
  useAction,
  useDiscardSecrets,
} from "./ui";

function useEmailProof() {
  const captured = useRef<{ value: string | null; revision: number }>(
    undefined,
  );
  const [proof, setProof] = useState<typeof captured.current>();
  const clear = useCallback(() => {
    captured.current = {
      value: null,
      revision: (captured.current?.revision ?? 0) + 1,
    };
    setProof(captured.current);
  }, []);
  useDiscardSecrets(clear);
  useEffect(() => {
    let active = true;
    function publish() {
      queueMicrotask(() => {
        if (active) setProof(captured.current);
      });
    }
    function capture() {
      const fragment = window.location.hash;
      const values =
        fragment && fragment.length <= 160
          ? new URLSearchParams(fragment.slice(1))
          : new URLSearchParams();
      const proof = values.get("token");
      captured.current = {
        value:
          values.size === 1 &&
          proof &&
          /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/.test(proof)
            ? proof
            : null,
        revision: (captured.current?.revision ?? 0) + 1,
      };
      if (fragment || window.location.search) {
        window.history.replaceState(
          window.history.state,
          "",
          window.location.pathname,
        );
      }
      publish();
    }
    function captureNewLink() {
      if (window.location.hash) capture();
    }
    if (captured.current === undefined) {
      capture();
    } else {
      publish();
    }
    window.addEventListener("hashchange", captureNewLink);
    return () => {
      active = false;
      window.removeEventListener("hashchange", captureNewLink);
    };
  }, []);
  return { token: proof?.value, revision: proof?.revision, clear };
}

function EmailRequest({ reset = false }: { reset?: boolean }) {
  const action = useAction();
  const [message, setMessage] = useState(false);
  return (
    <div className="stack">
      <form
        className="stack"
        method="post"
        onSubmit={(event) =>
          submit(event, action, async (fields) => {
            await authRequest(
              reset
                ? "/auth/forgot-password"
                : "/auth/email-verification/resend",
              {
                method: "POST",
                body: { email: field(fields, "email") },
              },
            );
            setMessage(true);
          })
        }
      >
        <EmailInput />
        <button disabled={action.disabled}>
          {reset ? "Send reset link" : "Send verification link"}
        </button>
      </form>
      {message && (
        <p role="status" className="notice">
          {reset
            ? "If password reset is available, you will receive an email."
            : "If verification is available, you will receive an email."}
        </p>
      )}
      <Feedback action={action} />
    </div>
  );
}

export function ForgotPassword() {
  return (
    <AuthPage title="Reset your password">
      <EmailRequest reset />
      <Link href="/login">Back to sign-in</Link>
    </AuthPage>
  );
}

export function VerifyEmail() {
  const proof = useEmailProof();
  const action = useAction();
  const [verified, setVerified] = useState(false);
  return (
    <AuthPage title="Verify email">
      {verified ? (
        <p role="status" className="notice">
          Email verified. You can now sign in.
        </p>
      ) : (
        <>
          {proof.token === undefined && <p role="status">Checking the link…</p>}
          {proof.token && (
            <button
              disabled={action.disabled}
              onClick={() =>
                void action.run(async () => {
                  await submitOneTime(
                    () =>
                      authRequest("/auth/email-verification/confirm", {
                        method: "POST",
                        body: { token: proof.token },
                      }),
                    proof.clear,
                  );
                  proof.clear();
                  setVerified(true);
                })
              }
            >
              Confirm email
            </button>
          )}
          {proof.token !== undefined && <EmailRequest />}
          <Feedback action={action} />
        </>
      )}
      <Link href="/login">Back to sign-in</Link>
    </AuthPage>
  );
}

export function AcceptInvitation() {
  const proof = useEmailProof();
  const action = useAction();
  const [accepted, setAccepted] = useState(false);
  return (
    <AuthPage title="Accept invitation">
      {accepted ? (
        <>
          <p role="status" className="notice">
            Check your email for a verification link. Your access is pending
            until you finish onboarding.
          </p>
          <Link href="/verify-email">Request another verification link</Link>
        </>
      ) : proof.token ? (
        <form
          className="stack"
          onSubmit={(event) =>
            submit(event, action, async (fields, form) => {
              const password = readNewPassword(fields, form);
              if (password === null) return;
              const { csrfToken } = await bootstrap();
              form.reset();
              await submitOneTime(
                () =>
                  authRequest("/auth/invitations/accept", {
                    method: "POST",
                    csrf: csrfToken,
                    body: {
                      token: proof.token,
                      displayName: field(fields, "displayName"),
                      password,
                    },
                  }),
                proof.clear,
              );
              proof.clear();
              setAccepted(true);
            })
          }
        >
          <label>
            Display name
            <input
              name="displayName"
              autoComplete="name"
              required
              maxLength={120}
            />
          </label>
          <NewPasswordInputs />
          <button disabled={action.disabled}>Accept invitation</button>
        </form>
      ) : (
        <p role="status">
          {proof.token === undefined
            ? "Checking the link…"
            : "Open your original invitation link to continue."}
        </p>
      )}
      <Feedback action={action} />
      <Link href="/login">Back to sign-in</Link>
    </AuthPage>
  );
}

export function ResetPassword() {
  const proof = useEmailProof();
  const action = useAction();
  const [verifiedRevision, setVerifiedRevision] = useState<number>();
  const router = useRouter();
  return (
    <AuthPage title="Choose a new password">
      {proof.token === undefined ? (
        <p role="status">Checking the link…</p>
      ) : !proof.token ? (
        <p role="alert">Open the original reset link or request a new one.</p>
      ) : verifiedRevision === proof.revision ? (
        <form
          className="stack"
          onSubmit={(event) =>
            submit(event, action, async (fields, form) => {
              const newPassword = readNewPassword(fields, form);
              if (newPassword === null) return;
              form.reset();
              await submitOneTime(
                () =>
                  authRequest("/auth/reset-password", {
                    method: "POST",
                    body: { token: proof.token, newPassword },
                  }),
                proof.clear,
              );
              proof.clear();
              announceSession("ended");
              router.replace("/login");
            })
          }
        >
          <NewPasswordInputs />
          <button disabled={action.disabled}>Reset password</button>
        </form>
      ) : (
        <button
          disabled={action.disabled}
          onClick={() =>
            void action.run(async () => {
              await authRequest("/auth/reset-password/verify", {
                method: "POST",
                body: { token: proof.token },
              });
              setVerifiedRevision(proof.revision);
            })
          }
        >
          Check reset link
        </button>
      )}
      <Feedback action={action} />
      <div className="row">
        <Link href="/forgot-password">Request a new reset link</Link>
        <Link href="/login">Back to sign-in</Link>
      </div>
    </AuthPage>
  );
}
