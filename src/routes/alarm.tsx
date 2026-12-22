import { createFileRoute } from "@tanstack/react-router";
import { AlarmList } from "@/components/AlarmList";
import { BottomNav } from "@/components/BottomNav";

export const Route = createFileRoute("/alarm")({
  head: () => ({
    meta: [
      { title: "Alarme · Slate" },
      {
        name: "description",
        content: "Alarmes que só desligam depois de chacoalhar o celular.",
      },
    ],
  }),
  component: AlarmPage,
});

function AlarmPage() {
  return (
    <div className="mx-auto min-h-screen max-w-md px-6 pb-28 pt-12">
      <header className="mb-8">
        <h1 className="text-[28px] font-medium tracking-tight">Alarme</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Crie alarmes com hora e dias da semana. Quando tocar, só desliga depois de chacoalhar o
          celular a quantidade de vezes que você escolher.
        </p>
      </header>
      <AlarmList />
      <BottomNav />
    </div>
  );
}
