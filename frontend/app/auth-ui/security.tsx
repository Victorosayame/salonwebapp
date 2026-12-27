"use client";

import { useCallback, useState } from "react";
import { explain, type CodeSet, type Session } from "./api";
import { useAccount } from "./account";
import { type PageResult, useRecords } from "./records";
import {
  Feedback,
  NewPasswordInputs,
  PasswordInput,
  RecoveryCodes,
  TotpInput,
  field,
  readNewPassword,
  submit,
  useAction,
  useConfirmationFocus,
  useDiscardSecrets,
} from "./ui";

export function Security() {
  return (
    <div className="stack">
      <h1>Account security</h1>
      <div className="settings-grid">
        <PasswordChange />
        <Reauthentication />
        <RecoveryCodeSettings />
      </div>
      <SessionList />
    </div>
  );
}

function useMandatoryFactor() {
  const { account } = useAccount();
  return account.currentMembership.roles.some(
    (role) => role === "OWNER" || role === "MANAGER" || role === "STAFF",
  );
}

function PasswordChange() {
  const action = useAction();
  const { write, finish } = useAccount();
  const mandatory = useMandatoryFactor();
  return (
    <section className="panel stack" aria-labelledby="password-title">
      <h2 id="password-title">Change password</h2>
      <p className="muted">
        Changing your password signs you out of every session, including this
        one.
      </p>
      <form
        className="stack"
        onSubmit={(event) =>
          submit(event, action, async (fields, form) => {
            const newPassword = readNewPassword(fields, form);
            if (newPassword === null) return;
            const code = field(fields, "code");
            const currentPassword = field(fields, "password");
            form.reset();
            await write("/auth/change-password", {
              currentPassword,
              newPassword,
              ...(code ? { code } : {}),
            });
            finish();
          })
        }
      >
        <PasswordInput label="Current password" />
        <NewPasswordInputs />
        <TotpInput required={mandatory} />
        <button disabled={action.disabled}>Change password and sign out</button>
      </form>
      <Feedback action={action} />
    </section>
  );
}

function Reauthentication() {
  const action = useAction();
  const { write, rotated } = useAccount();
  const mandatory = useMandatoryFactor();
  return (
    <section
      id="verify-identity"
      className="panel stack"
      aria-labelledby="reauth-title"
    >
      <h2 id="reauth-title">Verify your identity</h2>
      <p className="muted">
        Verify before regenerating recovery codes, revoking other sessions, or
        managing another member’s sessions.
      </p>
      <form
        className="stack"
        onSubmit={(event) =>
          submit(event, action, async (fields, form) => {
            const password = field(fields, "password");
            const code = field(fields, "code");
            form.reset();
            const result = await write<{
              csrfToken: string;
              reauthenticatedAt: string;
              validUntil: string;
            }>("/auth/reauthenticate", { password, ...(code ? { code } : {}) });
            await rotated(result.csrfToken, result.validUntil);
          })
        }
      >
        <PasswordInput label="Current password" />
        <TotpInput required={mandatory} />
        <button disabled={action.disabled}>Verify identity</button>
      </form>
      <Feedback action={action} />
    </section>
  );
}

function RecoveryCodeSettings() {
  const { write } = useAccount();
  const action = useAction();
  const [codes, setCodes] = useState<string[]>();
  const [confirming, setConfirming] = useState(false);
  const confirmationHeading = useConfirmationFocus(confirming);
  const [saved, setSaved] = useState(false);
  const discard = useCallback(() => setCodes(undefined), []);
  useDiscardSecrets(discard);
  return (
    <section className="panel stack" aria-labelledby="codes-title">
      <h2 id="codes-title" ref={confirmationHeading} tabIndex={-1}>
        Recovery codes
      </h2>
      {codes ? (
        <RecoveryCodes
          codes={codes}
          finish={() => {
            discard();
            setSaved(true);
          }}
        />
      ) : (
        <>
          <p className="muted">
            A new set invalidates all previous codes. Verify your identity with
            a fresh authenticator code first.
          </p>
          {confirming ? (
            <div className="row">
              <button
                disabled={action.disabled}
                onClick={() =>
                  void action.run(async () => {
                    const result = await write<CodeSet>(
                      "/auth/2fa/recovery-codes/regenerate",
                    );
                    setCodes(result.recoveryCodes);
                    setConfirming(false);
                    setSaved(false);
                  })
                }
              >
                Confirm new code set
              </button>
              <button
                className="secondary"
                disabled={action.busy}
                onClick={() => {
                  setConfirming(false);
                  confirmationHeading.current?.focus();
                }}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button className="secondary" onClick={() => setConfirming(true)}>
              Regenerate recovery codes
            </button>
          )}
          {saved && (
            <p className="notice" role="status">
              The new codes are no longer displayed.
            </p>
          )}
        </>
      )}
      <Feedback action={action} />
    </section>
  );
}

type Sessions = PageResult<Session> & { currentSessionId: string };

function SessionList() {
  const { account, write, finish, expire } = useAccount();
  const list = useRecords<Session, Sessions>("/auth/sessions", expire);
  const action = useAction();
  const [target, setTarget] = useState<
    { type: "others" } | { type: "one"; session: Session }
  >();
  const confirmationHeading = useConfirmationFocus(Boolean(target));
  const [result, setResult] = useState("");
  const currentId = list.data?.currentSessionId ?? account.session.id;
  return (
    <section className="panel stack" aria-labelledby="sessions-title">
      <h2 id="sessions-title">Active sessions</h2>
      <p className="muted">
        Sessions in {account.currentMembership.businessName}. Revocation here
        applies only to this business.
      </p>
      {list.error ? (
        <div className="stack">
          <p role="alert">{explain(list.error)}</p>
          <button className="secondary" onClick={() => void list.load()}>
            Try again
          </button>
        </div>
      ) : list.loading && !list.data ? (
        <p role="status">Loading sessions…</p>
      ) : list.data?.items.length === 0 ? (
        <p>No active sessions found.</p>
      ) : null}
      <ul className="records">
        {list.data?.items.map((session) => (
          <li key={session.id} className="stack">
            <h3>
              {session.id === currentId ? "Current session" : "Other session"}
            </h3>
            <p className="muted">
              Started <Time value={session.createdAt} /> · Last active{" "}
              <Time value={session.lastSeenAt} /> · Expires{" "}
              <Time value={session.expiresAt} />
            </p>
            <div>
              <button
                className="secondary"
                disabled={action.disabled}
                onClick={() => setTarget({ type: "one", session })}
              >
                {session.id === currentId
                  ? "Revoke current session"
                  : "Revoke session"}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <div className="row">
        {list.data?.nextCursor && (
          <button
            className="secondary"
            disabled={list.loading}
            onClick={() => void list.load(list.data?.nextCursor ?? undefined)}
          >
            Load more sessions
          </button>
        )}
        {list.data && (
          <button
            className="secondary"
            disabled={action.disabled}
            onClick={() => setTarget({ type: "others" })}
          >
            Revoke all other sessions
          </button>
        )}
      </div>
      {target && (
        <div className="stack">
          <h3 ref={confirmationHeading} tabIndex={-1}>
            Confirm session revocation
          </h3>
          <p>
            {target.type === "others"
              ? "This keeps your current session. Verify your identity first."
              : target.session.id === currentId
                ? "This signs you out of the current session."
                : "This signs out the selected session."}
          </p>
          <div className="row">
            <button
              disabled={action.disabled}
              onClick={() =>
                void action.run(async () => {
                  if (target.type === "others")
                    await write("/auth/sessions/revoke-others");
                  else {
                    await write(
                      `/auth/sessions/${target.session.id}`,
                      {},
                      "DELETE",
                    );
                    if (target.session.id === currentId) {
                      finish();
                      return;
                    }
                  }
                  setTarget(undefined);
                  setResult(
                    target.type === "others"
                      ? "Other sessions revoked."
                      : "Session revoked.",
                  );
                  await list.load();
                })
              }
            >
              Confirm revocation
            </button>
            <button
              className="secondary"
              disabled={action.busy}
              onClick={() => setTarget(undefined)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {result && (
        <p className="notice" role="status">
          {result}
        </p>
      )}
      <Feedback action={action} />
    </section>
  );
}

function Time({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}
