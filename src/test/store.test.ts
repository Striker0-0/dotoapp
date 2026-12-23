import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayKey, splitByDay, useStore } from "@/lib/store";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);

function startTimerTask() {
  const store = useStore.getState();
  store.resetData();
  const id = store.addGlobalTask({ title: "Foco", recurrence: "Repetitive", baseType: "Time" });
  store.addToMyDay(id, "Time", 120);
  const daily = useStore.getState().dailyTasks[0]!;
  return { id, dailyId: daily.id };
}

const history = () =>
  useStore.getState().globalTasks[0]!.history.map((e) => [e.date, e.amountLogged]);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("timers", () => {
  it("splits a run at 04:00", () => {
    expect(splitByDay(at(20, 3).getTime(), at(20, 5).getTime())).toEqual([
      { date: dayKey(at(19, 12)), minutes: 60 },
      { date: dayKey(at(20, 12)), minutes: 60 },
    ]);
  });

  it("logs each part of an overnight run on its own day", () => {
    vi.setSystemTime(at(19, 22));
    const { dailyId } = startTimerTask();
    useStore.getState().setDailyProgress(dailyId, 30);
    vi.setSystemTime(at(20, 3));
    useStore.getState().startTimer(dailyId);
    vi.setSystemTime(at(20, 4, 15));
    useStore.getState().checkReset();
    expect(history()).toEqual([
      [dayKey(at(19, 12)), 90],
      [dayKey(at(20, 12)), 15],
    ]);
    expect(useStore.getState().dailyTasks).toEqual([]);
  });

  it("does the same when the timer is paused after 04:00", () => {
    vi.setSystemTime(at(20, 3, 30));
    const { dailyId } = startTimerTask();
    useStore.getState().startTimer(dailyId);
    vi.setSystemTime(at(20, 4, 30));
    useStore.getState().stopTimer(dailyId);
    expect(history()).toEqual([
      [dayKey(at(19, 12)), 30],
      [dayKey(at(20, 12)), 30],
    ]);
  });

  it("does not count time twice when the value is edited while running", () => {
    vi.setSystemTime(at(20, 10));
    const { dailyId } = startTimerTask();
    useStore.getState().startTimer(dailyId);
    vi.setSystemTime(at(20, 10, 20));
    useStore.getState().setDailyProgress(dailyId, 25);
    vi.setSystemTime(at(20, 10, 30));
    useStore.getState().stopTimer(dailyId);
    expect(useStore.getState().dailyTasks[0]!.currentValue).toBe(35);
  });

  it("keeps the running time when the task is removed from My Day", () => {
    vi.setSystemTime(at(20, 10));
    const { dailyId } = startTimerTask();
    useStore.getState().startTimer(dailyId);
    vi.setSystemTime(at(20, 10, 40));
    useStore.getState().removeDailyTask(dailyId);
    expect(history()).toEqual([[dayKey(at(20, 12)), 40]]);
    expect(useStore.getState().dailyTasks).toEqual([]);
  });
});
