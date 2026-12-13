import { expect, type Page } from "@playwright/test";

/**
 * `/canvas` 不再要求登录（匿名访客走本地项目 + BYOK），所以规格测试不再必须
 * 伪造会话。需要验证"登录后的云端行为"（云项目、钱包、会员）的规格仍然用这个
 * 伪造会话，把 session 探针答成真实用户。
 */
export const authenticatedSession = {
  user: {
    id: "99999999-9999-4999-8999-999999999999",
    email: "creator@example.com",
    displayName: "创作者",
    createdAt: "2026-07-16T12:00:00.000Z",
  },
  expiresAt: "2026-08-16T12:00:00.000Z",
} as const;

export async function mockAuthenticatedSession(page: Page) {
  await page.route("**/api/v1/auth/session", (route) =>
    route.fulfill({
      json: { ok: true, data: authenticatedSession },
    }),
  );
}

/** Open the real creation rail and click through its actual hit area. */
export async function addCanvasNode(page: Page, name: string) {
  const rail = page.getByRole("navigation", { name: "创建工具" });
  await rail.getByLabel("添加节点").hover();
  await expect(rail.getByLabel("添加节点")).toHaveAttribute("aria-expanded", "true");
  await rail.getByRole("menuitem", { name }).click();
}
