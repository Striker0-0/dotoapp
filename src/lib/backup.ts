import { Capacitor, registerPlugin } from "@capacitor/core";

const Backup = registerPlugin<{
  save(opts: { name: string; data: string }): Promise<{ saved: boolean }>;
}>("Backup");

/** Saves a JSON file. Returns a message for the user, or "" if they cancelled. */
export async function saveBackupFile(name: string, data: string): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const { saved } = await Backup.save({ name, data });
    return saved ? "Backup salvo." : "";
  }
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return "Backup salvo na pasta Downloads.";
}
