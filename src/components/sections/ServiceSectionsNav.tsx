export function ServiceSectionsNav({ sections }: { sections: { id: string; label: string }[] }) {
  return (
    <nav aria-label="На этой странице" className="container-page mt-4">
      <ul className="surface flex flex-wrap gap-x-1 gap-y-1 p-2 sm:px-4">
        {sections.map(({ id, label }) => (
          <li key={id}>
            <a
              href={`#${id}`}
              className="inline-flex min-h-10 items-center rounded-[var(--radius-control)] px-2.5 py-1.5 text-sm font-medium text-ink underline decoration-bronze underline-offset-4 transition-colors hover:bg-mist sm:px-3"
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
