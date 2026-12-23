export function formatDateDDMMYYYY(dateString?: string | null) {
  if (!dateString) return "sem data";
  const parts = dateString.split("-");
  if (parts.length !== 3) return dateString;
  const [y = "", m = "", d = ""] = parts;
  return `${d.padStart(2, "0")}-${m.padStart(2, "0")}-${y}`;
}
