import { afterEach, describe, expect, it, vi } from "vitest";
import { getPublicClientIp } from "@/lib/client-ip";

const { headersMock } = vi.hoisted(() => ({ headersMock: vi.fn() }));
vi.mock("next/headers", () => ({ headers: headersMock }));

afterEach(() => vi.unstubAllEnvs());

describe("IP для лимитов публичных форм", () => {
  it("не использует входящие заголовки без подтверждённого прокси", async () => {
    vi.stubEnv("TRUST_TIMEWEB_REAL_IP", "false");
    headersMock.mockResolvedValue(new Headers({ "x-real-ip": "198.51.100.14" }));
    expect(await getPublicClientIp()).toBeNull();
  });

  it("проверяет формат доверенного адреса и не берёт X-Forwarded-For", async () => {
    vi.stubEnv("TRUST_TIMEWEB_REAL_IP", "true");
    headersMock.mockResolvedValue(new Headers({ "x-real-ip": "fe80::1%eth0", "x-forwarded-for": "198.51.100.15" }));
    expect(await getPublicClientIp()).toBeNull();
    headersMock.mockResolvedValue(new Headers({ "x-real-ip": "2001:0db8::1" }));
    expect(await getPublicClientIp()).toBe("[2001:db8::1]");
  });
});
