import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { company } from "@/config/company";
import { sendAdminLoginCode, sendMail } from "@/lib/mail";
import { renderRequestEmail } from "@/lib/mail-templates";

const { deliver } = vi.hoisted(() => ({ deliver: vi.fn().mockResolvedValue({}) }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: deliver }) } }));

describe("Письма CRM", () => {
  beforeEach(() => {
    deliver.mockClear();
    vi.stubEnv("SMTP_HOST", "mail.example.test");
    vi.stubEnv("SMTP_USER", "sender@example.test");
    vi.stubEnv("SMTP_PASSWORD", "fixture");
    vi.stubEnv("MAIL_TO", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("отправляет заявку на корпоративный адрес в HTML и обычном тексте", async () => {
    const email = renderRequestEmail({
      title: "Новая заявка с сайта",
      fields: [["Имя", "<strong>Клиент & партнёр</strong>"]],
      description: "Первая строка\nВторая <img src=x>",
      details: "Получено согласие",
      adminLink: "https://crm.example.test/admin/zayavki/test?a=1&b=2",
    });
    await sendMail({ subject: "Заявка с сайта", ...email, replyTo: "lead@example.test" });

    expect(deliver).toHaveBeenCalledWith(expect.objectContaining({
      to: [company.contacts.email],
      replyTo: "lead@example.test",
      subject: "Заявка с сайта",
    }));
    expect(email.text).toContain("Имя: <strong>Клиент & партнёр</strong>");
    expect(email.html).toContain("&lt;strong&gt;Клиент &amp; партнёр&lt;/strong&gt;");
    expect(email.html).toContain("Первая строка<br>Вторая &lt;img");
    expect(email.html).toContain('href="https://crm.example.test/admin/zayavki/test?a=1&amp;b=2"');
  });

  it("отправляет код только на адрес нужного аккаунта", async () => {
    vi.stubEnv("MAIL_TO", "other@example.test");
    await sendAdminLoginCode("manager@example.test", "012345");
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledWith(expect.objectContaining({
      to: "manager@example.test",
      subject: "Код входа в CRM «Интегро»",
      text: expect.stringContaining("Код входа: 012345"),
      html: expect.stringContaining(">012345</p>"),
    }));
  });
});
