"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { AuthError, explain } from "./api";

export function AuthPage({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <main className="auth-page">
      <header>
        <Link href="/" className="eyebrow">
          Salon platform
        </Link>
        <h1>{title}</h1>
      </header>
      <div className="panel stack">{children}</div>
    </main>
  );
}

const subscribeToHydration = () => () => {};

export function useAction() {
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [retryUntil, setRetryUntil] = useState(0);
  useEffect(() => {
    if (!retryUntil) return;
    const timer = window.setTimeout(
      () => setRetryUntil(0),
      Math.max(0, retryUntil - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [retryUntil]);
  async function run(work: () => Promise<void>) {
    if (!hydrated || active.current || Date.now() < retryUntil) return;
    active.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (reason) {
      setError(reason);
      if (reason instanceof AuthError && reason.retryAfter)
        setRetryUntil(Date.now() + reason.retryAfter * 1000);
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  return {
    run,
    busy,
    disabled: !hydrated || busy || retryUntil > 0,
    error,
    retryUntil,
  };
}

export function useConfirmationFocus(open: boolean) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement;
    const title = heading.current;
    title?.focus();
    return () => {
      if (
        trigger instanceof HTMLButtonElement &&
        trigger.isConnected &&
        (document.activeElement === document.body ||
          document.activeElement === title)
      ) {
        trigger.focus();
      }
    };
  }, [open]);
  return heading;
}

export function Feedback({ action }: { action: ReturnType<typeof useAction> }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (action.error) ref.current?.focus();
  }, [action.error]);
  if (action.busy) return <p role="status">Working…</p>;
  if (!action.error) return null;
  const until = action.retryUntil
    ? new Date(action.retryUntil).toLocaleTimeString()
    : null;
  return (
    <p ref={ref} tabIndex={-1} role="alert" className="notice error">
      {explain(action.error)} {until && <>Try again after {until}.</>}
    </p>
  );
}

export function submit(
  event: FormEvent<HTMLFormElement>,
  action: ReturnType<typeof useAction>,
  work: (fields: FormData, form: HTMLFormElement) => Promise<void>,
) {
  event.preventDefault();
  const form = event.currentTarget;
  const fields = new FormData(form);
  void action.run(() => work(fields, form));
}

export const field = (fields: FormData, name: string) =>
  String(fields.get(name) ?? "");

export function EmailInput() {
  return (
    <label>
      Email address
      <input
        name="email"
        type="email"
        autoComplete="email"
        maxLength={254}
        required
      />
    </label>
  );
}

export function PasswordInput({
  name = "password",
  label = "Password",
  fresh = false,
}: {
  name?: string;
  label?: string;
  fresh?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type="password"
        autoComplete={fresh ? "new-password" : "current-password"}
        required
      />
    </label>
  );
}

export function NewPasswordInputs() {
  return (
    <>
      <p className="muted">
        Use 12 to 128 characters. Spaces and symbols are allowed.
      </p>
      <PasswordInput name="newPassword" label="New password" fresh />
      <PasswordInput name="confirmation" label="Repeat new password" fresh />
    </>
  );
}

export function readNewPassword(fields: FormData, form: HTMLFormElement) {
  const password = field(fields, "newPassword");
  if (password !== field(fields, "confirmation")) {
    const confirmation = form.elements.namedItem("confirmation");
    if (confirmation instanceof HTMLInputElement) {
      confirmation.setCustomValidity("The passwords do not match.");
      confirmation.reportValidity();
      confirmation.setCustomValidity("");
    }
    return null;
  }
  return password;
}

export function TotpInput({ required = true }: { required?: boolean }) {
  return (
    <label>
      {required ? "Authenticator code" : "Authenticator code, if configured"}
      <input
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required={required}
      />
    </label>
  );
}

export function useDiscardSecrets(discard: () => void) {
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) discard();
    };
    const channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel("salon-account");
    channel?.addEventListener("message", (event) => {
      if (event.data === "ended") discard();
    });
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pageshow", restore);
      channel?.close();
    };
  }, [discard]);
}

export function RecoveryCodes({
  codes,
  finish,
}: {
  codes: string[];
  finish: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const action = useAction();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  function download() {
    const url = URL.createObjectURL(
      new Blob([codes.join("\n") + "\n"], { type: "text/plain" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "salon-recovery-codes.txt";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="stack" aria-labelledby="recovery-title">
      <h2 id="recovery-title" tabIndex={-1} ref={heading}>
        Save your recovery codes
      </h2>
      <p>
        Each code can be used once. Save them somewhere private before
        continuing.
      </p>
      <ul className="code-list">
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ul>
      <div className="row">
        <button
          type="button"
          className="secondary"
          disabled={action.disabled}
          onClick={() =>
            void action.run(async () => {
              await navigator.clipboard.writeText(codes.join("\n"));
              setCopied(true);
            })
          }
        >
          Copy codes
        </button>
        <button type="button" className="secondary" onClick={download}>
          Download codes
        </button>
        <button type="button" onClick={finish}>
          Done
        </button>
      </div>
      {copied && <p role="status">Codes copied.</p>}
      <Feedback action={action} />
    </section>
  );
}
