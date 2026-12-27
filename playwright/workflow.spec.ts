import { test, expect, Page } from "@playwright/test";
const routes = {
  customer: ["orders", "checkout", "support"],
  restaurant: ["orders", "analytics"],
  rider: ["offers", "deliveries"],
  admin: [
    "orders",
    "riders",
    "analytics",
    "dispatch",
    "simulator",
    "support",
    "live-map",
  ],
};
async function login(page: Page, role: string) {
  await page.goto("/" + role);
  await page.getByLabel("Email").fill(role + "@tomato.live");
  await page.getByLabel("Password").fill("tomato-demo-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Sign out")).toBeVisible();
}
async function sizes(page: Page) {
  for (const width of [360, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
}
for (const [role, tabs] of Object.entries(routes)) {
  test(role + " authenticated screens", async ({ page }) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await login(page, role);
    for (const tab of ["", ...tabs]) {
      if (tab) await page.goto("/" + role + "/" + tab);
      await expect(page.getByText("Sign out")).toBeVisible();
      await expect(page.getByText("Loading workspace…")).toHaveCount(0);
      await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
      await sizes(page);
    }
    expect(errors).toEqual([]);
  });
}
test("customer through delivery", async ({ context }) => {
  test.setTimeout(90000);
  const [c, k, r] = await Promise.all(
    ["customer", "restaurant", "rider"].map(async (role) => {
      const p = await context.newPage();
      await login(p, role);
      return p;
    }),
  );
  const click = (p: Page, name: string) =>
    p.getByRole("button", { name, exact: true }).click({ timeout: 15000 });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({latitude:28.6315,longitude:77.2167});
  await r.getByLabel("Location source").selectOption("gps");
  await click(r, "Go online");
  try {
    await c.getByRole("spinbutton").first().fill("1");
    await c.getByText(/Checkout ·/).click();
    await c.getByLabel("Address").fill("Connaught Place Test");
    await c.getByText(/Place order ·/).click();
    await c.waitForURL("**/orders/*");
    const id = "#" + c.url().split("/").pop()!.slice(0, 8);
    await click(c, "Complete mock payment");
    const ticket = k.locator("section").filter({ hasText: id });
    await ticket.getByText("Accept order").click({ timeout: 15000 });
    await ticket.getByText("Mark ready").click({ timeout: 15000 });
    await r
      .locator(".row")
      .filter({ hasText: id })
      .getByText("Accept offer")
      .click({ timeout: 15000 });
    const delivery = r.locator("section").filter({ hasText: id });
    await delivery.getByText("Pick up").click({ timeout: 15000 });
    await expect(c.getByRole("heading", { name: "PICKED UP" })).toBeVisible({
      timeout: 10000,
    });
    await context.setGeolocation({latitude:28.6201,longitude:77.2101});
    await expect(c.getByText(/Rider online.*Estimated 1 min/)).toBeVisible({timeout:14000});
    await delivery.getByText("Mark delivered").click({ timeout: 15000 });
    await expect(c.getByRole("heading", { name: "DELIVERED" })).toBeVisible({
      timeout: 10000,
    });
    await sizes(c);
  } finally {
    await click(r, "Go offline");
  }
});
