import { expect, test, type Page } from "@playwright/test";

const origin =
  process.env.P6_BROWSER_WEB_ORIGIN ??
  `http://localhost:${process.env.P6_BROWSER_WEB_PORT ?? 3191}`;
const timestamp = () => new Date(Date.now() + 15 * 60_000).toISOString();
const csrf = { csrfToken: "fixture-csrf", expiresAt: timestamp() };
const fragment = "a".repeat(22) + "." + "b".repeat(43);
const password = "Fictional browser password";
const codes = ["test-code-1", "test-code-2", "test-code-3"];
const session = (id: string) => ({
  id,
  createdAt: timestamp(),
  lastSeenAt: timestamp(),
  expiresAt: timestamp(),
});
const scope = {
  id: "membership",
  businessId: "business",
  businessName: "Sample Salon",
  businessSlug: "sample",
  roles: ["OWNER"],
  status: "ACTIVE",
};
const account = (id = "first") => ({
  user: {
    id: "account",
    displayName: "Sample Owner",
    email: "owner@example.test",
    emailVerifiedAt: timestamp(),
  },
  currentMembership: scope,
  activeMemberships: [scope],
  session: session(id),
  csrfToken: csrf.csrfToken,
});
type Reply = { status?: number; body?: object };
type Request = {
  path: string;
  method: string;
  header?: string;
  payload: unknown;
};

async function simulate(
  page: Page,
  respond: (request: Request) => Reply | Promise<Reply>,
) {
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const headers = {
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "content-type, x-csrf-token",
      "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
      "access-control-expose-headers": "Retry-After",
    };
    const method = request.method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    const url = new URL(request.url());
    const result = await respond({
      path: url.pathname.slice("/api/v1".length) + url.search,
      method,
      header: request.headers()["x-csrf-token"],
      payload: request.postDataJSON() as unknown,
    });
    await route.fulfill({
      status: result.status ?? 200,
      headers,
      ...(result.body ? { json: result.body } : {}),
    });
  });
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill("owner@example.test");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("B01/B02 distinguishes invalid credentials and restricted accounts", async ({
  page,
}) => {
  const denial = [
    { status: 401, code: "INVALID_CREDENTIALS", text: /incorrect/ },
    {
      status: 403,
      code: "EMAIL_VERIFICATION_REQUIRED",
      text: /Verify your email/,
    },
    { status: 403, code: "ACCOUNT_INACTIVE", text: /inactive/ },
    { status: 403, code: "STAFF_PROFILE_REQUIRED", text: /staff profile/ },
    { status: 403, code: "MEMBERSHIP_INACTIVE", text: /cannot sign in/ },
  ];
  let index = 0;
  await simulate(page, ({ path, method, header }) => {
    if (path === "/auth/csrf") {
      expect(method).toBe("POST");
      return { body: csrf };
    }
    expect(header).toBe(csrf.csrfToken);
    const { status, code } = denial[index];
    return { status, body: { code } };
  });
  for (const [step, item] of denial.entries()) {
    index = step;
    await login(page);
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      item.text,
    );
    await expect(page).toHaveURL(/\/login$/);
  }
});

test("B03/B04 only submits email and invitation proofs after interaction", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Verify email", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Send verification link" }),
  ).toBeVisible();
  const writes: string[] = [];
  await simulate(page, ({ path, method, header, payload }) => {
    if (method === "POST") writes.push(path);
    if (path === "/auth/csrf") return { body: csrf };
    if (path === "/auth/invitations/accept") {
      expect(header).toBe(csrf.csrfToken);
      expect(payload).toEqual({
        token: fragment,
        displayName: "Sample Staff",
        password,
      });
      return { status: 202, body: { next: "VERIFY_EMAIL" } };
    }
    return { status: 204 };
  });
  await page.goto("/invitations/accept#token=" + fragment);
  await expect(
    page.getByRole("button", { name: "Accept invitation" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/invitations\/accept$/);
  expect(writes).toEqual([]);
  await page.getByLabel("Display name").fill("Sample Staff");
  await page.getByLabel("New password", { exact: true }).fill(password);
  await page.getByLabel("Repeat new password").fill(password);
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page.getByRole("status")).toContainText("pending");
  await page.goto("/verify-email#token=" + fragment);
  await expect(
    page.getByRole("button", { name: "Confirm email" }),
  ).toBeVisible();
  expect(writes).toEqual(["/auth/csrf", "/auth/invitations/accept"]);
  await page.getByRole("button", { name: "Confirm email" }).click();
  await expect(page.getByRole("status")).toContainText("Email verified");
  expect(writes.at(-1)).toBe("/auth/email-verification/confirm");
});

test("B05/B12 strips reset fragments and requires separate verify and reset actions", async ({
  page,
}) => {
  const writes: string[] = [];
  await simulate(page, ({ path, payload }) => {
    writes.push(path);
    if (path === "/auth/reset-password/verify")
      expect(payload).toEqual({ token: fragment });
    if (path === "/auth/reset-password")
      expect(payload).toEqual({ token: fragment, newPassword: password });
    return { status: 204 };
  });
  await page.goto("/reset-password#token=" + fragment);
  await expect(
    page.getByRole("button", { name: "Check reset link" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/reset-password$/);
  expect(writes).toEqual([]);
  await page.reload();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "original reset link",
  );
  expect(writes).toEqual([]);
  await page.goto("/reset-password#token=" + fragment);
  await page.getByRole("button", { name: "Check reset link" }).click();
  await page.getByLabel("New password", { exact: true }).fill(password);
  await page.getByLabel("Repeat new password").fill(password);
  await page
    .getByRole("button", { name: "Reset password", exact: true })
    .click();
  await expect(page).toHaveURL(/\/login$/);
  expect(writes).toEqual([
    "/auth/reset-password/verify",
    "/auth/reset-password",
  ]);
  expect(
    await page.evaluate(() => [localStorage.length, sessionStorage.length]),
  ).toEqual([0, 0]);
});

test("B07/B08 preserves leading zeroes and never restores the displayed replacement codes", async ({
  page,
}) => {
  const phases: string[] = [];
  const secrets = [
    password,
    csrf.csrfToken,
    "fixture recovery code",
    "TESTONLYKEY",
    ...codes,
  ];
  let exposed = false;
  function inspect(value: string) {
    exposed ||= secrets.some(
      (secret) =>
        value.includes(secret) || value.includes(encodeURIComponent(secret)),
    );
  }
  page.on("console", (message) => inspect(message.text()));
  page.on("pageerror", (error) => inspect(error.message));
  page.on("request", (request) => inspect(request.url()));
  await simulate(page, ({ path, header, payload }) => {
    phases.push(path);
    if (path.startsWith("/auth/csrf")) return { body: csrf };
    if (path === "/auth/login")
      return {
        status: 202,
        body: {
          next: "VERIFY_TOTP",
          challengeExpiresAt: timestamp(),
          csrfToken: csrf.csrfToken,
        },
      };
    expect(header).toBe(csrf.csrfToken);
    if (path === "/auth/2fa/recovery")
      return { status: 202, body: { next: "REPLACE_TOTP" } };
    if (path === "/auth/2fa/enrolment")
      return {
        body: {
          manualKey: "TESTONLYKEY",
          otpauthUri: "otpauth://totp/test",
          expiresAt: timestamp(),
        },
      };
    expect(payload).toEqual({ code: "001234" });
    return { body: { recoveryCodes: codes, remainingCodeCount: codes.length } };
  });
  await login(page);
  await page.getByRole("link", { name: "Use a recovery code" }).click();
  await page.getByLabel("Recovery code").fill("fixture recovery code");
  await page.getByRole("button", { name: "Start replacement" }).click();
  await expect(page).toHaveURL(/authenticator-replacement$/);
  await page.reload();
  await page.getByRole("button", { name: "Show setup key" }).click();
  await expect(page.getByText("TESTONLYKEY")).toBeVisible();
  await page.getByLabel("Authenticator code").fill("001234");
  await page.getByRole("button", { name: "Confirm authenticator" }).click();
  await expect(
    page.getByRole("heading", { name: "Save your recovery codes" }),
  ).toBeFocused();
  await expect(page.getByText(codes[0], { exact: true })).toBeVisible();
  expect(
    await page.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      databases: (await indexedDB.databases()).length,
      caches: (await caches.keys()).length,
    })),
  ).toEqual({ local: 0, session: 0, databases: 0, caches: 0 });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download codes" }).click();
  expect((await download).suggestedFilename()).toBe("salon-recovery-codes.txt");
  await page.reload();
  await expect(page.getByText(codes[0], { exact: true })).toHaveCount(0);
  expect(exposed).toBe(false);
  expect(
    phases.filter((path) => path === "/auth/csrf?kind=challenge"),
  ).toHaveLength(3);
});

test("B06/B09/B11 handles a rejected CSRF write without replay and clears a revoked session", async ({
  page,
}) => {
  let deleteCalls = 0;
  let proofReads = 0;
  await simulate(page, ({ path, method, header }) => {
    if (path === "/auth/me") return { body: account() };
    if (path === "/auth/sessions")
      return {
        body: {
          items: [session("first")],
          currentSessionId: "first",
          nextCursor: null,
        },
      };
    if (path === "/auth/csrf")
      return { body: { ...csrf, csrfToken: "fixture-csrf-" + ++proofReads } };
    if (method === "DELETE" && path === "/auth/sessions/first") {
      deleteCalls++;
      expect(header).toBe("fixture-csrf-" + deleteCalls);
      return deleteCalls === 1
        ? { status: 403, body: { code: "CSRF_INVALID" } }
        : { status: 204 };
    }
    throw new Error("Unexpected fixture operation");
  });
  await page.goto("/dashboard/settings/security");
  await expect(
    page.getByRole("heading", { name: "Current session" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Revoke current session" }).click();
  await page.getByRole("button", { name: "Confirm revocation" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "security proof changed",
  );
  expect(deleteCalls).toBe(1);
  await page.getByRole("button", { name: "Confirm revocation" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(deleteCalls).toBe(2);
});

test("B11 hides restricted content after a server-side session expiry", async ({
  page,
}) => {
  await simulate(page, () => ({
    status: 401,
    body: { code: "AUTHENTICATION_REQUIRED" },
  }));
  await page.goto("/dashboard/settings/invitations");
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "expired",
  );
  await expect(page.getByRole("heading", { name: "Invitations" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
});

test("B09 pages current-business sessions and separates reauthentication from bulk revocation", async ({
  page,
}) => {
  let rotated = false;
  let othersRevoked = false;
  const mutations: string[] = [];
  await simulate(page, ({ path, header, payload, method }) => {
    const id = rotated ? "rotated" : "first";
    if (path === "/auth/me") return { body: account(id) };
    if (path === "/auth/csrf")
      return {
        body: rotated ? { ...csrf, csrfToken: "rotated-proof" } : csrf,
      };
    if (path === "/auth/sessions")
      return {
        body: {
          items: [session(id)],
          currentSessionId: id,
          nextCursor: othersRevoked ? null : "next",
        },
      };
    if (path === "/auth/sessions?cursor=next")
      return {
        body: {
          items: [session("peer")],
          currentSessionId: id,
          nextCursor: null,
        },
      };
    expect(method).toBe("POST");
    mutations.push(path);
    if (path === "/auth/reauthenticate") {
      expect(header).toBe(csrf.csrfToken);
      expect(payload).toEqual({ password, code: "001234" });
      rotated = true;
      return {
        body: {
          csrfToken: "rotated-proof",
          reauthenticatedAt: new Date().toISOString(),
          validUntil: timestamp(),
        },
      };
    }
    expect(path).toBe("/auth/sessions/revoke-others");
    expect(header).toBe("rotated-proof");
    expect(payload).toEqual({});
    othersRevoked = true;
    return { status: 204 };
  });
  await page.goto("/dashboard/settings/security");
  await page.getByRole("button", { name: "Load more sessions" }).click();
  await expect(
    page.getByRole("heading", { name: "Other session", exact: true }),
  ).toBeVisible();
  const verification = page.getByRole("region", {
    name: "Verify your identity",
  });
  await verification.getByLabel("Current password").fill(password);
  await verification
    .getByLabel("Authenticator code", { exact: true })
    .fill("001234");
  await verification.getByRole("button", { name: "Verify identity" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Identity verified until" }),
  ).toBeVisible();
  expect(mutations).toEqual(["/auth/reauthenticate"]);
  await page.getByRole("button", { name: "Revoke all other sessions" }).click();
  await page.getByRole("button", { name: "Confirm revocation" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Other sessions revoked" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Current session" }),
  ).toBeVisible();
});

test("B11 synchronizes sign-out across tabs without persisting authentication state", async ({
  page,
  context,
}) => {
  let ended = false;
  const respond = ({ path }: Request) => {
    if (path === "/auth/csrf") return { body: csrf };
    if (path === "/auth/logout") {
      ended = true;
      return { status: 204 };
    }
    return ended
      ? { status: 401, body: { code: "AUTHENTICATION_REQUIRED" } }
      : { body: account() };
  };
  await simulate(page, respond);
  const other = await context.newPage();
  await simulate(other, respond);
  await page.goto("/dashboard");
  await other.goto("/dashboard");
  await expect(
    other.getByRole("heading", { name: "Sample Owner" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(other.getByRole("main").getByRole("alert")).toContainText(
    "expired",
  );
  await expect(
    other.getByText("owner@example.test", { exact: true }),
  ).toHaveCount(0);
  expect(
    await other.evaluate(() => [localStorage.length, sessionStorage.length]),
  ).toEqual([0, 0]);
});

test("B05 prevents a reset proof from being resubmitted after an uncertain write", async ({
  page,
}) => {
  let resetCount = 0;
  await simulate(page, ({ path }) => {
    if (path === "/auth/reset-password/verify") return { status: 204 };
    resetCount++;
    return { status: 503, body: { code: "AUTH_DEPENDENCY_UNAVAILABLE" } };
  });
  await page.goto("/reset-password#token=" + fragment);
  await page.getByRole("button", { name: "Check reset link" }).click();
  await page.getByLabel("New password", { exact: true }).fill(password);
  await page.getByLabel("Repeat new password").fill(password);
  await page
    .getByRole("button", { name: "Reset password", exact: true })
    .click();
  await expect(page.getByText(/temporarily unavailable/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Reset password", exact: true }),
  ).toHaveCount(0);
  expect(resetCount).toBe(1);
});

test("B06 submits a password change with scoped session proof and returns to sign-in", async ({
  page,
}) => {
  let changed = false;
  await simulate(page, ({ path, header, payload }) => {
    if (path === "/auth/me") return { body: account() };
    if (path === "/auth/sessions")
      return {
        body: { items: [], currentSessionId: "first", nextCursor: null },
      };
    if (path === "/auth/csrf") return { body: csrf };
    expect(path).toBe("/auth/change-password");
    expect(header).toBe(csrf.csrfToken);
    expect(payload).toEqual({
      currentPassword: password,
      newPassword: "New fictional password",
      code: "001234",
    });
    changed = true;
    return { status: 204 };
  });
  await page.goto("/dashboard/settings/security");
  const region = page.getByRole("region", { name: "Change password" });
  await region.getByLabel("Current password").fill(password);
  await region
    .getByLabel("New password", { exact: true })
    .fill("New fictional password");
  await region.getByLabel("Repeat new password").fill("New fictional password");
  await region.getByLabel("Authenticator code").fill("001234");
  await region
    .getByRole("button", { name: "Change password and sign out" })
    .click();
  await expect(page).toHaveURL(/\/login$/);
  expect(changed).toBe(true);
});

test("B10 uses the projected membership ID for admin revocation", async ({
  page,
}) => {
  let requested = false;
  const membershipId = "a".repeat(24);
  await simulate(page, ({ path, method, header }) => {
    if (path === "/auth/me") return { body: account() };
    if (path === "/auth/csrf") return { body: csrf };
    if (path === "/business/memberships/invitations")
      return {
        body: {
          items: [
            {
              id: "invitation",
              membershipId,
              email: "staff@example.test",
              displayName: "Sample Member",
              roles: ["STAFF"],
              status: "ACCEPTED",
              expiresAt: timestamp(),
            },
          ],
          nextCursor: null,
        },
      };
    expect(path).toBe(`/admin/memberships/${membershipId}/sessions`);
    expect(method).toBe("DELETE");
    expect(header).toBe(csrf.csrfToken);
    requested = true;
    return { status: 403, body: { code: "REAUTHENTICATION_REQUIRED" } };
  });
  await page.goto("/dashboard/settings/invitations");
  await page.getByRole("button", { name: "Revoke business sessions" }).click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "Verify your identity",
  );
  expect(requested).toBe(true);
});

test("staff invitation submits the selected pending profile", async ({
  page,
}) => {
  const id = "f".repeat(24);
  let submitted = false;
  await simulate(page, ({ path, method, header, payload }) => {
    if (path === "/auth/me") return { body: account() };
    if (path === "/auth/csrf") return { body: csrf };
    if (path === "/admin/staff?status=PENDING")
      return {
        body: {
          items: [
            {
              id,
              displayName: "Sample Professional",
              slug: "sample-professional",
            },
          ],
          nextCursor: null,
        },
      };
    expect(path).toBe("/business/memberships/invitations");
    if (method === "GET") return { body: { items: [], nextCursor: null } };
    expect(header).toBe(csrf.csrfToken);
    expect(payload).toEqual({
      email: "staff@example.test",
      displayName: "Sample Professional",
      roles: ["STAFF"],
      staffProfileId: id,
    });
    submitted = true;
    return { status: 201, body: {} };
  });
  await page.goto("/dashboard/settings/invitations");
  await page.getByRole("checkbox", { name: "Staff" }).check();
  await page.getByLabel("Pending staff profile").selectOption(id);
  await page.getByLabel("Display name").fill("Sample Professional");
  await page.getByLabel("Email address").fill("staff@example.test");
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("Invitation created.")).toBeVisible();
  expect(submitted).toBe(true);
});

test("B12 provides keyboard access at a mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Salon platform" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Email address")).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("Final acceptance announces pending and failed sign-in, then focuses the error", async ({
  page,
}) => {
  let respond!: () => void;
  const pending = new Promise<void>((resolve) => {
    respond = resolve;
  });
  await simulate(page, async ({ path }) => {
    if (path === "/auth/csrf") return { body: csrf };
    await pending;
    return { status: 401, body: { code: "INVALID_CREDENTIALS" } };
  });
  try {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/login");
    await expect(page).toHaveTitle(/Staff sign in/);
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("link", { name: "Salon platform" }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    const email = page.getByLabel("Email address");
    await expect(email).toBeFocused();
    await email.fill("owner@example.test");
    await page.keyboard.press("Tab");
    const secret = page.getByLabel("Password", { exact: true });
    await expect(secret).toBeFocused();
    await secret.fill(password);
    await page.keyboard.press("Tab");
    const signIn = page.getByRole("button", { name: "Sign in", exact: true });
    await expect(signIn).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(signIn).toBeDisabled();
    await expect(page.getByRole("main").getByRole("status")).toHaveText(
      "Working…",
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    respond();
    const error = page.getByRole("main").getByRole("alert");
    await expect(error).toContainText("incorrect");
    await expect(error).toBeFocused();
    await expect(signIn).toBeEnabled();
  } finally {
    respond();
  }
});

test("Final acceptance moves focus into and out of session confirmation", async ({
  page,
}) => {
  await simulate(page, ({ path }) =>
    path === "/auth/me"
      ? { body: account() }
      : {
          body: {
            items: [session("first")],
            currentSessionId: "first",
            nextCursor: null,
          },
        },
  );
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/dashboard/settings/security");
  await expect(page).toHaveTitle(/Account security/);
  const revoke = page.getByRole("button", { name: "Revoke current session" });
  await revoke.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Confirm session revocation" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Confirm revocation" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(revoke).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("B12 disables credential submission before hydration", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    for (const [route, label] of [
      ["/login", "Sign in"],
      ["/login/totp", "Verify code"],
      ["/login/recovery-code", "Start replacement"],
    ]) {
      await page.goto(origin + route);
      await expect(
        page.getByRole("button", { name: label, exact: true }),
      ).toBeDisabled();
      await expect(page.locator("main form")).toHaveAttribute("method", "post");
    }
  } finally {
    await context.close();
  }
});
