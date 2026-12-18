import "server-only";
import { getAdminAccount } from "@/lib/admin/auth";

export async function tekRole() {
  const account = await getAdminAccount();
  if (account === "primary") return { account, owner: true } as const;
  if (account === "manager" && process.env.TEK_ALLOW_MANAGER === "true") return { account, owner: false } as const;
  return null;
}
