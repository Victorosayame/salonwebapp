import { expect, test, type Locator, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { resolve } from "node:path";

type Fixture = {
  owner: string;
  invitee: string;
  staff: string;
  customer: string;
  password: string;
  message(kind: string, email: string): string | undefined;
  notice(kind: string, email: string): boolean;
  generateTotp(secret: string, timestamp: Date): Promise<string>;
  close(): Promise<void>;
};

const enabled = process.env.P6_REAL_BROWSER === "1";
const webOrigin =
  process.env.P6_BROWSER_WEB_ORIGIN ??
  `http://localhost:${process.env.P6_BROWSER_WEB_PORT ?? 3191}`;
const apiOrigin = process.env.P6_BROWSER_API_ORIGIN ?? "http://localhost:4191";

test.describe("Browser against the retaining NestJS API", () => {
  test.skip(
    !enabled,
    "The real Atlas Browser fixture requires its explicit opt-in.",
  );
  test.describe.configure({ mode: "serial", timeout: 480_000 });
  let fixture: Fixture;
  let recoveryCode: string;
  let ownerKey: string;
  let ownerCodeStep = 0;

  test.beforeAll(async () => {
    const requireFixture = createRequire(resolve("package.json"));
    const harness = requireFixture(
      resolve("backend/test/phase6-browser-fixture.cjs"),
    ) as {
      createBrowserFixture(
        webOrigin: string,
        apiOrigin: string,
      ): Promise<Fixture>;
    };
    fixture = await harness.createBrowserFixture(webOrigin, apiOrigin);
  });

  test.afterAll(async () => {
    await fixture?.close();
  });

  async function signIn(
    page: Page,
    email: string,
    password = fixture.password,
  ) {
    await page.goto("/login");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  }

  async function mail(kind: string, email: string) {
    await expect
      .poll(() => Boolean(fixture.message(kind, email)), { timeout: 30_000 })
      .toBe(true);
    return fixture.message(kind, email)!;
  }

  async function expectPrivateBrowserState(page: Page) {
    expect(
      await page.evaluate(async () => ({
        localEntries: localStorage.length,
        sessionEntries: sessionStorage.length,
        indexedDatabases: (await indexedDB.databases()).length,
        cacheEntries: (await caches.keys()).length,
        readableAuthCookie:
          /(?:^|;\s*)(?:__Host-)?salon_(?:session|auth_challenge)=/.test(
            document.cookie,
          ),
        proofInLocation: Boolean(location.hash || location.search),
      })),
    ).toEqual({
      localEntries: 0,
      sessionEntries: 0,
      indexedDatabases: 0,
      cacheEntries: 0,
      readableAuthCookie: false,
      proofInLocation: false,
    });
  }

  async function addAuthenticator(page: Page) {
    await page.getByRole("button", { name: "Show setup key" }).click();
    const setup = page.locator("code.secret");
    const secret = await setup.innerText();
    const code = await fixture.generateTotp(secret, new Date());
    await page.getByLabel("Authenticator code").fill(code);
    const reply = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          "/api/v1/auth/2fa/enrolment/confirm" &&
        response.request().method() === "POST",
      { timeout: 90_000 },
    );
    await page.getByRole("button", { name: "Confirm authenticator" }).click();
    const status = (await reply).status();
    if (status !== 200)
      throw new Error(`Authenticator confirmation returned HTTP ${status}.`);
    await expect(page.locator(".code-list li")).toHaveCount(10, {
      timeout: 35_000,
    });
    await expectPrivateBrowserState(page);
    return secret;
  }

  async function ownerTotp(page: Page | Locator) {
    await expect
      .poll(() => Math.floor(Date.now() / 30_000), { timeout: 40_000 })
      .toBeGreaterThan(ownerCodeStep);
    const now = new Date();
    ownerCodeStep = Math.floor(now.getTime() / 30_000);
    await page
      .getByLabel("Authenticator code", { exact: true })
      .fill(await fixture.generateTotp(ownerKey, now));
  }

  test("B01–B04/B07 real owner verification, TOTP enrolment and invitation acceptance", async ({
    page,
    browser,
  }) => {
    await signIn(page, fixture.owner);
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Verify your email",
      {
        timeout: 35_000,
      },
    );
    await page.getByRole("link", { name: "Verify email", exact: true }).click();
    await expect(page).toHaveURL(/\/verify-email$/, { timeout: 45_000 });
    const verificationPage = page.getByRole("main");
    await expect(
      verificationPage.getByRole("heading", {
        name: "Verify email",
        exact: true,
      }),
    ).toBeVisible({ timeout: 45_000 });
    await verificationPage.getByLabel("Email address").fill(fixture.owner);
    await page.getByRole("button", { name: "Send verification link" }).click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "If verification is available" }),
    ).toBeVisible();
    const ownerLink = await mail("VERIFICATION", fixture.owner);
    await page.goto(ownerLink).catch(() => {
      throw new Error("Could not load the verification page.");
    });
    await expect(
      page.getByRole("button", { name: "Confirm email" }),
    ).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => location.hash === ""))
      .toBe(true);
    await page.getByRole("button", { name: "Confirm email" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Email verified" }),
    ).toBeVisible();
    await signIn(page, fixture.owner);
    await expect(page).toHaveURL(/\/login\/enrolment$/, { timeout: 35_000 });
    ownerKey = await addAuthenticator(page);
    recoveryCode = (await page.locator(".code-list li").allTextContents())[0];
    await page.getByRole("button", { name: "Done" }).click();
    await expect(
      page.getByRole("heading", { name: "Salon account" }),
    ).toBeVisible();
    const cookies = await page.context().cookies(apiOrigin);
    const opaque = cookies.find(
      (cookie) => cookie.name === "__Host-salon_session",
    );
    expect(
      Boolean(opaque?.secure && opaque.httpOnly && opaque.sameSite === "Lax"),
    ).toBe(true);
    await expectPrivateBrowserState(page);
    await page.getByRole("link", { name: "Invitations", exact: true }).click();
    const invitationForm = page.getByRole("region", {
      name: "Invite a team member",
    });
    await invitationForm
      .getByLabel("Display name", { exact: true })
      .fill("Fictional Receptionist");
    await invitationForm
      .getByLabel("Email address", { exact: true })
      .fill(fixture.invitee);
    await invitationForm.getByLabel("Receptionist", { exact: true }).check();
    await invitationForm
      .getByRole("button", { name: "Send invitation", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "Invitation created" }),
    ).toBeVisible({ timeout: 35_000 });
    const context = await browser.newContext();
    try {
      const invited = await context.newPage();
      const invitation = await mail("INVITATION", fixture.invitee);
      await invited.goto(invitation).catch(() => {
        throw new Error("Could not load the invitation page.");
      });
      await invited.getByLabel("Display name").fill("Fictional Receptionist");
      await invited
        .getByLabel("New password", { exact: true })
        .fill(fixture.password);
      await invited.getByLabel("Repeat new password").fill(fixture.password);
      await invited.getByRole("button", { name: "Accept invitation" }).click();
      await expect(
        invited.getByRole("status").filter({ hasText: "pending" }),
      ).toBeVisible({
        timeout: 35_000,
      });
      const verification = await mail("VERIFICATION", fixture.invitee);
      await invited.goto(verification).catch(() => {
        throw new Error("Could not load invitee verification.");
      });
      await invited.getByRole("button", { name: "Confirm email" }).click();
      await expect(
        invited.getByRole("status").filter({ hasText: "Email verified" }),
      ).toBeVisible();
      await signIn(invited, fixture.invitee);
      await expect(
        invited.getByRole("heading", { name: "Salon account" }),
      ).toBeVisible({ timeout: 35_000 });
    } finally {
      await context.close();
    }
  });

  test("B02/B08/B09/B13 real synthetic staff, replacement, revocation and notices", async ({
    page,
  }) => {
    await signIn(page, fixture.customer);
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "cannot sign in",
      {
        timeout: 35_000,
      },
    );
    await signIn(page, fixture.staff);
    await expect(page).toHaveURL(/\/login\/enrolment$/, { timeout: 35_000 });
    await test.step("Complete synthetic staff enrolment", () =>
      addAuthenticator(page));
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText(/· STAFF$/)).toBeVisible();
    await signIn(page, fixture.owner);
    await expect(page).toHaveURL(/\/login\/totp$/, { timeout: 35_000 });
    await page.getByRole("link", { name: "Use a recovery code" }).click();
    await page.getByLabel("Recovery code").fill(recoveryCode);
    await page.getByRole("button", { name: "Start replacement" }).click();
    await expect(page).toHaveURL(/authenticator-replacement$/, {
      timeout: 35_000,
    });
    await page.reload();
    await expect
      .poll(() => fixture.notice("RECOVERY_CODE_USED", fixture.owner))
      .toBe(true);
    const replacementKey =
      await test.step("Confirm owner authenticator replacement", () =>
        addAuthenticator(page));
    ownerCodeStep = Math.floor(Date.now() / 30_000);
    expect(replacementKey !== ownerKey).toBe(true);
    ownerKey = replacementKey;
    await page.getByRole("button", { name: "Done" }).click();
    await expect(
      page.getByRole("heading", { name: "Salon account" }),
    ).toBeVisible();
    await expect
      .poll(() => fixture.notice("TOTP_REPLACED", fixture.owner))
      .toBe(true);
    await page.getByRole("link", { name: "Security", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Current session" }),
    ).toBeVisible({ timeout: 35_000 });
    await page.getByRole("button", { name: "Revoke current session" }).click();
    await page.getByRole("button", { name: "Confirm revocation" }).click();
    await expect(page).toHaveURL(/\/login$/, { timeout: 35_000 });
    expect(
      (await page.context().cookies(apiOrigin)).some(
        (cookie) => cookie.name === "__Host-salon_session",
      ),
    ).toBe(false);
  });

  test("B05/B06/B09/B11/B13 real reset, session invalidation, reauthentication and password change", async ({
    page,
    browser,
  }) => {
    const prior = await browser.newContext();
    try {
      const oldSession = await prior.newPage();
      await signIn(oldSession, fixture.owner);
      await expect(oldSession).toHaveURL(/\/login\/totp$/, { timeout: 35_000 });
      await ownerTotp(oldSession);
      await oldSession.getByRole("button", { name: "Verify code" }).click();
      await expect(
        oldSession.getByRole("heading", { name: "Salon account" }),
      ).toBeVisible();
      await page.goto("/forgot-password");
      await page.getByLabel("Email address").fill(fixture.owner);
      await page.getByRole("button", { name: "Send reset link" }).click();
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: "If password reset is available" }),
      ).toBeVisible({ timeout: 35_000 });
      const link = await mail("PASSWORD_RESET", fixture.owner);
      await page.goto(link).catch(() => {
        throw new Error("Could not load the reset page.");
      });
      await page.getByRole("button", { name: "Check reset link" }).click();
      await page
        .getByLabel("New password", { exact: true })
        .fill("Another fictional passphrase");
      await page
        .getByLabel("Repeat new password")
        .fill("Another fictional passphrase");
      await page
        .getByRole("button", { name: "Reset password", exact: true })
        .click();
      await expect(page).toHaveURL(/\/login$/, { timeout: 35_000 });
      await oldSession.reload();
      await expect(
        oldSession.getByRole("main").getByRole("alert"),
      ).toContainText("expired");
      await signIn(page, fixture.owner);
      await expect(page.getByRole("main").getByRole("alert")).toContainText(
        "incorrect",
        {
          timeout: 35_000,
        },
      );
      await signIn(page, fixture.owner, "Another fictional passphrase");
      await expect(page).toHaveURL(/\/login\/totp$/, { timeout: 35_000 });
      await ownerTotp(page);
      await page.getByRole("button", { name: "Verify code" }).click();
      await page.getByRole("link", { name: "Security", exact: true }).click();
      const verification = page.getByRole("region", {
        name: "Verify your identity",
      });
      await verification
        .getByLabel("Current password")
        .fill("Another fictional passphrase");
      await ownerTotp(verification);
      await verification
        .getByRole("button", { name: "Verify identity" })
        .click();
      await expect(
        page.getByRole("status").filter({ hasText: "Identity verified until" }),
      ).toBeVisible({ timeout: 35_000 });
      await page
        .getByRole("button", { name: "Revoke all other sessions" })
        .click();
      await page.getByRole("button", { name: "Confirm revocation" }).click();
      await expect(
        page.getByRole("status").filter({ hasText: "Other sessions revoked" }),
      ).toBeVisible({ timeout: 35_000 });
      const change = page.getByRole("region", { name: "Change password" });
      await change
        .getByLabel("Current password", { exact: true })
        .fill("Another fictional passphrase");
      await change
        .getByLabel("New password", { exact: true })
        .fill("Final fictional passphrase");
      await change
        .getByLabel("Repeat new password")
        .fill("Final fictional passphrase");
      await ownerTotp(change);
      await change
        .getByRole("button", { name: "Change password and sign out" })
        .click();
      await expect(page).toHaveURL(/\/login$/, { timeout: 35_000 });
      await expect
        .poll(() => fixture.notice("PASSWORD_CHANGED", fixture.owner))
        .toBe(true);
      expect(
        (await page.context().cookies(apiOrigin)).some(
          ({ name }) =>
            name === "__Host-salon_session" ||
            name === "__Host-salon_auth_challenge",
        ),
      ).toBe(false);
    } finally {
      await prior.close();
    }
  });
});
