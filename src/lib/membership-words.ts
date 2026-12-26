import type { EntityCapability } from "@/lib/auth/entity-access";

/**
 * A person's place in an organization. The title is what someone wrote and is
 * shown as it is; the role is a database word ("admin"), so it gets a capital.
 */
export function roleLabel(title: string | null, role: string | null): string {
  if (title) return title;
  const word = role?.trim();
  if (!word) return "Member";
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/** What a membership lets a person do, in one line. */
export function allowsLine(capabilities: readonly EntityCapability[]): string {
  const words = [
    capabilities.includes("entity:read") && "see",
    capabilities.includes("entity:manage") && "change",
    capabilities.includes("entity:members") && "add people to",
  ].filter((word) => word !== false);
  const last = words.pop();
  if (!last) return "";
  return `You can ${words.length > 0 ? `${words.join(", ")} and ` : ""}${last} it`;
}
