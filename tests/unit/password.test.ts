import { afterEach, describe, expect, it, vi } from "vitest";
import { adminAccountEnabled, adminPasswordStatus, verifyAdminCredentials } from "@/lib/admin/password";

const primaryLogin = "pyatakovvv@gmail.com";
const managerLogin = "pog_07@mail.ru";

afterEach(() => vi.unstubAllEnvs());

describe("admin account credentials", () => {
  it("keeps the primary password requirement and allows a ten-character manager password", () => {
    vi.stubEnv("ADMIN_PASSWORD", "TooShort10");
    vi.stubEnv("ADMIN_MANAGER_PASSWORD", "DemoMgr7Q9");

    expect(adminPasswordStatus()).toBe("too_short");
    expect(adminAccountEnabled("primary")).toBe(false);
    expect(verifyAdminCredentials(primaryLogin, "TooShort10")).toBeNull();
    expect(adminAccountEnabled("manager")).toBe(true);
    expect(verifyAdminCredentials(managerLogin, "DemoMgr7Q9")).toBe("manager");
  });

  it("matches each login to its own exact password", () => {
    const primaryPassword = "primary-demo-password";
    const managerPassword = "DemoMgr7Q9";
    vi.stubEnv("ADMIN_PASSWORD", primaryPassword);
    vi.stubEnv("ADMIN_MANAGER_PASSWORD", managerPassword);

    expect(verifyAdminCredentials(primaryLogin, primaryPassword)).toBe("primary");
    expect(verifyAdminCredentials(` ${managerLogin.toUpperCase()} `, managerPassword)).toBe("manager");
    expect(verifyAdminCredentials(managerLogin, primaryPassword)).toBeNull();
    expect(verifyAdminCredentials(primaryLogin, managerPassword)).toBeNull();
    expect(verifyAdminCredentials(managerLogin, `${managerPassword} `)).toBeNull();
    expect(verifyAdminCredentials("pyatakovvv@gmail.ru", primaryPassword)).toBeNull();
    expect(verifyAdminCredentials("other@example.com", primaryPassword)).toBeNull();
  });

  it("keeps the primary account available until the manager password is set", () => {
    vi.stubEnv("ADMIN_PASSWORD", "primary-demo-password");
    vi.stubEnv("ADMIN_MANAGER_PASSWORD", "");
    expect(verifyAdminCredentials(primaryLogin, "primary-demo-password")).toBe("primary");
    expect(adminAccountEnabled("manager")).toBe(false);
    expect(verifyAdminCredentials(managerLogin, "")).toBeNull();
  });
});
