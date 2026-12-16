import { describe, expect, it } from "vitest";
import { getServiceCatalog } from "@/config/service-details";
import { formServiceFor, getServicePage, servicePages } from "@/config/service-pages";
import { services } from "@/config/services";

const allSlugs = new Set([...services.map((s) => s.slug), ...servicePages.map((p) => p.slug)]);

describe("service pages", () => {
  it("gives every catalog entry a unique page under its direction", () => {
    expect(services.map((s) => s.slug)).toEqual(["sudebnaya-ekspertiza", "ekspertnye-issledovaniya"]);
    expect(servicePages).toHaveLength(14);
    expect(getServicePage("stroitelno-tehnicheskaya-ekspertiza")?.parent).toBe("sudebnaya-ekspertiza");
    const catalog = getServiceCatalog();
    expect(new Set(catalog.flatMap((service) => service.catalog.map((item) => item.pageSlug))))
      .toEqual(new Set(servicePages.map((page) => page.slug)));
    for (const service of catalog) {
      for (const item of service.catalog) {
        expect(getServicePage(item.pageSlug)?.title).toBe(item.title);
        expect(getServicePage(item.pageSlug)?.parent).toBe(service.slug);
        expect(formServiceFor(item.pageSlug)).toBe(service.slug);
      }
    }
    for (const key of ["slug", "title", "metaTitle", "metaDescription"] as const) {
      const values = [...servicePages.map((p) => p[key]), ...services.map((s) => (key === "metaTitle" ? s.title : (s as never)[key]))].filter(Boolean);
      expect(new Set(values).size).toBe(values.length);
    }
  });

  it.each(servicePages.map((p) => [p.slug, p] as const))("%s: SEO and links", (_slug, page) => {
    expect(page.metaDescription.length).toBeGreaterThanOrEqual(110);
    expect(page.metaDescription.length).toBeLessThanOrEqual(200);
    expect(page.metaTitle.length).toBeLessThanOrEqual(60);
    expect(page.slug).toMatch(/^[a-z0-9-]+$/);
    for (const slug of page.related) expect(allSlugs.has(slug)).toBe(true);
    for (const item of page.differences.items) if (item.href) expect(allSlugs.has(item.href.replace("/uslugi/", ""))).toBe(true);
    expect(formServiceFor(page.slug)).toBe(page.formService);
  });

  it("does not promise results, prices or terms", () => {
    const text = JSON.stringify(servicePages).toLowerCase();
    for (const word of ["гарантируем", "гарантия результата", "₽", "руб.", "рабочих дней", "лучший", "лучшие", "№1", "отзыв"]) {
      expect(text).not.toContain(word);
    }
  });

  it("maps form service for base and unknown slugs", () => {
    expect(formServiceFor("sudebnaya-ekspertiza")).toBe("sudebnaya-ekspertiza");
    expect(formServiceFor("ocenka")).toBe("");
    expect(formServiceFor("unknown")).toBe("");
    expect(formServiceFor(undefined)).toBe("");
  });
});
