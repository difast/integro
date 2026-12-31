import { services } from "@/config/services";

export const requestDirections = [
  ...services.map(({ slug, title }) => ({ slug, title })),
  { slug: "other", title: "Другое" },
];

export function requestDirection(slug: string) {
  return slug === "" ? { slug: "", title: "Не выбрано" } : requestDirections.find(item => item.slug === slug);
}

export const unnamedRequest = "Без имени";
