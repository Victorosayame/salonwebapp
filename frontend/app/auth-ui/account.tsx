"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AuthError,
  announceSession,
  authRequest,
  explain,
  sessionProof,
  type Account,
} from "./api";
import { AuthPage, Feedback, useAction } from "./ui";

type AccountContext = {
  account: Account;
  write<T>(
    path: `/${string}`,
    body?: object,
    method?: "POST" | "DELETE",
  ): Promise<T>;
  rotated(csrfToken: string, validUntil: string): Promise<void>;
  finish(): void;
  expire(): void;
};

const Context = createContext<AccountContext | null>(null);
export function useAccount() {
  const context = useContext(Context);
  if (!context) throw new Error("Account context required");
  return context;
}

export function AccountShell({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account>();
  const [issue, setIssue] = useState<unknown>();
  const [verifiedUntil, setVerifiedUntil] = useState<string>();
  const read = useRef<AbortController | null>(null);
  const csrf = useRef<string | undefined>(undefined);
  const sessionId = useRef<string | undefined>(undefined);
  const tabChannel = useRef<BroadcastChannel | null>(null);
  const router = useRouter();
  const action = useAction();

  const invalidate = useCallback(() => {
    read.current?.abort();
    csrf.current = undefined;
    sessionId.current = undefined;
    setAccount(undefined);
    setVerifiedUntil(undefined);
  }, []);
  const finish = useCallback(() => {
    invalidate();
    announceSession("ended");
    router.replace("/login");
  }, [invalidate, router]);
  const expire = useCallback(() => {
    invalidate();
    setIssue(new AuthError(401, "AUTHENTICATION_REQUIRED"));
  }, [invalidate]);

  const refresh = useCallback(async () => {
    read.current?.abort();
    const request = new AbortController();
    read.current = request;
    setIssue(undefined);
    try {
      const next = await authRequest<Account>("/auth/me", {
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      if (sessionId.current && next.session.id !== sessionId.current) {
        csrf.current = undefined;
        setVerifiedUntil(undefined);
      }
      sessionId.current = next.session.id;
      setAccount(next);
    } catch (error) {
      if (request.signal.aborted) return;
      invalidate();
      setIssue(error);
    }
  }, [invalidate]);

  useEffect(() => {
    const start = () => {
      void refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") start();
    };
    const onRestore = (event: PageTransitionEvent) => {
      if (event.persisted) start();
    };
    const channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel("salon-account");
    tabChannel.current = channel;
    channel?.addEventListener("message", (event) => {
      if (event.data === "ended") {
        expire();
      }
      if (event.data === "changed") {
        invalidate();
        if (document.visibilityState === "visible") start();
      }
    });
    const frame = window.requestAnimationFrame(start);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onRestore);
    return () => {
      window.cancelAnimationFrame(frame);
      read.current?.abort();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onRestore);
      tabChannel.current = null;
      channel?.close();
    };
  }, [expire, invalidate, refresh]);

  const expiresAt = account?.session.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setTimeout(
      () => {
        invalidate();
        setIssue(new AuthError(401, "AUTHENTICATION_REQUIRED"));
      },
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [expiresAt, invalidate]);

  async function write<T>(
    path: `/${string}`,
    body?: object,
    method: "POST" | "DELETE" = "POST",
  ) {
    try {
      csrf.current ??= (await sessionProof()).csrfToken;
      return await authRequest<T>(path, { method, csrf: csrf.current, body });
    } catch (error) {
      if (
        error instanceof AuthError &&
        error.status === 401 &&
        error.code === "AUTHENTICATION_REQUIRED"
      ) {
        invalidate();
        setIssue(error);
      } else if (
        !(error instanceof AuthError) ||
        error.code === "CSRF_INVALID" ||
        error.status === 503
      ) {
        csrf.current = undefined;
        await refresh();
      }
      throw error;
    }
  }

  async function rotated(token: string, validUntil: string) {
    setAccount(undefined);
    sessionId.current = undefined;
    csrf.current = token;
    setVerifiedUntil(validUntil);
    // A channel does not receive messages it sends itself.
    tabChannel.current?.postMessage("changed");
    await refresh();
  }

  if (!account) {
    return (
      <AuthPage title="Salon account">
        {issue ? (
          <>
            <p role="alert" className="notice error">
              {explain(issue)}
            </p>
            <div className="row">
              <Link href="/login" className="button">
                Sign in
              </Link>
              {!(issue instanceof AuthError && issue.status === 401) && (
                <button className="secondary" onClick={() => void refresh()}>
                  Try again
                </button>
              )}
            </div>
          </>
        ) : (
          <p role="status">Checking your session…</p>
        )}
      </AuthPage>
    );
  }
  const roles = account.currentMembership.roles;
  return (
    <Context.Provider value={{ account, write, rotated, finish, expire }}>
      <div className="dashboard">
        <header className="dashboard-header">
          <Link href="/dashboard" className="eyebrow">
            {account.currentMembership.businessName}
          </Link>
          <nav aria-label="Account navigation" className="row">
            <Link href="/dashboard/settings/security">Security</Link>
            {(roles.includes("OWNER") || roles.includes("MANAGER")) && (
              <Link href="/dashboard/settings/invitations">Invitations</Link>
            )}
            <button
              className="secondary"
              disabled={action.disabled}
              onClick={() =>
                void action.run(async () => {
                  await write("/auth/logout");
                  finish();
                })
              }
            >
              Sign out
            </button>
          </nav>
        </header>
        <Feedback action={action} />
        {verifiedUntil && (
          <p role="status" className="notice">
            Identity verified until{" "}
            <time dateTime={verifiedUntil}>
              {new Date(verifiedUntil).toLocaleTimeString()}
            </time>
            .
          </p>
        )}
        <main key={account.session.id}>{children}</main>
      </div>
    </Context.Provider>
  );
}

export function AccountOverview() {
  const { account } = useAccount();
  return (
    <div className="stack">
      <h1>Salon account</h1>
      <section className="panel stack" aria-labelledby="account-title">
        <h2 id="account-title">{account.user.displayName}</h2>
        <p>{account.user.email}</p>
        <p className="muted">
          {account.currentMembership.businessName} ·{" "}
          {account.currentMembership.roles.join(", ")}
        </p>
        <p className="muted">
          Session expires at{" "}
          <time dateTime={account.session.expiresAt}>
            {new Date(account.session.expiresAt).toLocaleString()}
          </time>
          .
        </p>
        <div>
          <Link href="/dashboard/settings/security">
            Manage account security
          </Link>
        </div>
      </section>
    </div>
  );
}
