import "server-only";
import { query } from "@/lib/db";
import type { Contractor, ContractorFields } from "./fields";

export const CONTRACTORS_PAGE_SIZE = 12;

export async function listContractors(search: string, archived: boolean, page: number) {
  const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  const digits = search.replace(/\D/g, "");
  return query<Pick<Contractor, "id" | "name" | "specialty" | "city" | "phone" | "email" | "messenger">>(
    `SELECT id, name, specialty, city, phone, email, messenger FROM contractors
      WHERE archived = $1 AND (
        $2 = '%%' OR concat_ws(' ', name, specialty, city, organization, phone, email, messenger, qualifications, terms, notes) ILIKE $2
        OR (length($3) >= 5 AND regexp_replace(phone, '[^0-9]', '', 'g') LIKE '%' || $3 || '%')
      ) ORDER BY lower(name), id LIMIT $4 OFFSET $5`,
    [archived, like, digits, CONTRACTORS_PAGE_SIZE + 1, (page - 1) * CONTRACTORS_PAGE_SIZE],
  );
}

export async function getContractor(id: string) {
  const [record] = await query<Contractor>(
    "SELECT id, name, specialty, city, organization, phone, email, messenger, qualifications, terms, notes, archived, version FROM contractors WHERE id = $1",
    [id],
  );
  return record ?? null;
}

export async function saveContractor(id: string, fields: ContractorFields, version: number | null) {
  const { name, specialty, city, organization, phone, email, messenger, qualifications, terms, notes } = fields;
  const values = [id, name, specialty, city, organization, phone, email, messenger, qualifications, terms, notes];
  if (version === null) {
    const [record] = await query<{ id: string }>(
      `INSERT INTO contractors (id, name, specialty, city, organization, phone, email, messenger, qualifications, terms, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO NOTHING RETURNING id`, values);
    if (record) return true;
    const current = await getContractor(id);
    return current?.version === 1 && !current.archived &&
      Object.entries(fields).every(([key, value]) => current[key as keyof ContractorFields] === value);
  }
  const [record] = await query<{ id: string }>(
    `UPDATE contractors SET name=$2, specialty=$3, city=$4, organization=$5, phone=$6, email=$7, messenger=$8,
        qualifications=$9, terms=$10, notes=$11, version=version+1, updated_at=now()
      WHERE id=$1 AND version=$12 RETURNING id`,
    [...values, version],
  );
  return Boolean(record);
}

export async function archiveContractor(id: string, version: number, archived: boolean) {
  const [record] = await query<{ id: string }>(
    "UPDATE contractors SET archived=$3, version=version+1, updated_at=now() WHERE id=$1 AND version=$2 RETURNING id",
    [id, version, archived],
  );
  return Boolean(record);
}
