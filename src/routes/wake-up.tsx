import { createFileRoute } from "@tanstack/react-router";
import { BottomNav } from "@/components/BottomNav";
import { WakeUpTimer } from "@/components/WakeUpTimer";

export const Route = createFileRoute("/wake-up")({
  head: () => ({
    meta: [
      { title: "Despertar · Slate" },
      {
        name: "description",
        content:
          "Timer de despertar: só desliga depois de chacoalhar o celular quantas vezes você escolher.",
      },
    ],
  }),
  component: WakeUp,
});

function WakeUp() {
  return (
    <div className="mx-auto min-h-screen max-w-md px-6 pb-28 pt-12">
      <header className="mb-8">
        <h1 className="text-[28px] font-medium tracking-tight">Despertar</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Defina quanto tempo falta para acordar. Quando tocar, só desliga depois de chacoalhar o
          celular a quantidade de vezes que você escolher.
        </p>
      </header>
      <WakeUpTimer />
      <BottomNav />
    </div>
  );
}
